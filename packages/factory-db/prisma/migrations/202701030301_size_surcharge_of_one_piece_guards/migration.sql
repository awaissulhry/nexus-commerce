-- The price steps of a line: a size surcharge may be a change of the line's own price.
--
-- Until now SIZE_SURCHARGE only stood beside the running price, per size of a size grid. One piece made to measure has no size rows: it is graded from one
-- size of the list, and what that size adds is a change of the piece's price. Such a step has `delta` and `unitPrice` like any other change, and `sizes` names
-- that one size with the same figure. And NET may carry `reasonCode` (and its `note`): a net a person typed that is just what the steps make. No change leads
-- to it, so nothing else would tell that it was typed, and the next change of the size would move it. Every waterfall that was right before is right now: only
-- these two forms are new.
-- Forward only. REPLACED WHOLE: "factory_price_steps_problem"(jsonb, numeric, numeric). Its body until now is the one of 202611011203_sales_pricing_w2b_guards
-- (no folder between has touched it); whoever replaces it next starts from the body below. Its triggers ("factory_sales_line_w2b5_pricing" on QuoteLine and
-- SalesOrderLine) and the three helpers it calls stay as they are.

CREATE OR REPLACE FUNCTION "factory_price_steps_problem"(steps jsonb, unit_price numeric, list_price numeric) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  known CONSTANT text[] := ARRAY['kind', 'unitPrice', 'delta', 'pct', 'sizes', 'source', 'reasonCode', 'label', 'note'];
  step jsonb;
  entry record;
  i integer := 0;
  n integer;
  kind text;
  running numeric;
  price numeric;
  change numeric;
  pct numeric;
  sizes integer;
BEGIN
  IF steps IS NULL OR jsonb_typeof(steps) <> 'array' THEN
    RETURN 'the waterfall is a list of steps';
  END IF;
  n := jsonb_array_length(steps);
  IF n < 2 OR n > 50 THEN
    RETURN 'the waterfall has 2 to 50 steps: a start, the changes, and NET';
  END IF;
  FOR step IN SELECT e.value FROM jsonb_array_elements(steps) WITH ORDINALITY AS e(value, ord) ORDER BY e.ord LOOP
    i := i + 1;
    IF jsonb_typeof(step) <> 'object' THEN
      RETURN format('step %s is not an object', i);
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(step) AS k(name) WHERE k.name <> ALL (known)) THEN
      RETURN format('step %s has a field the waterfall does not know (it knows %s)', i, array_to_string(known, ', '));
    END IF;
    kind := CASE WHEN jsonb_typeof(step -> 'kind') = 'string' THEN step ->> 'kind' END;
    IF kind IS NULL OR kind NOT IN ('LIST', 'SUGGESTED', 'BREAK', 'SIZE_SURCHARGE', 'OPTION', 'DISCOUNT', 'MANUAL', 'NET') THEN
      RETURN format('step %s has no kind of the waterfall (LIST, SUGGESTED, BREAK, SIZE_SURCHARGE, OPTION, DISCOUNT, MANUAL, NET)', i);
    END IF;
    IF step ? 'label' AND (jsonb_typeof(step -> 'label') <> 'string' OR NOT "factory_recall_words_ok"(step ->> 'label', 200, false)) THEN
      RETURN format('step %s (%s): its label is one line of 1 to 200 characters', i, kind);
    END IF;
    IF step ? 'note' AND (jsonb_typeof(step -> 'note') <> 'string' OR NOT "factory_recall_words_ok"(step ->> 'note', 500, true)) THEN
      RETURN format('step %s (%s): its note is 1 to 500 characters', i, kind);
    END IF;
    IF step ? 'source' AND NOT "factory_sales_pricing_source_ok"(step -> 'source') THEN
      RETURN format('step %s (%s): its source is { "type": a record type, "id": a UUID }', i, kind);
    END IF;
    IF (kind IN ('LIST', 'SUGGESTED', 'BREAK', 'SIZE_SURCHARGE', 'OPTION') AND NOT step ? 'source')
       OR (kind IN ('MANUAL', 'NET') AND step ? 'source') THEN
      RETURN format('step %s (%s): a list price, a suggested price, a break, a size surcharge and an option name their source; a manual change and NET name none', i, kind);
    END IF;
    IF step ? 'reasonCode' AND (kind NOT IN ('MANUAL', 'DISCOUNT', 'NET') OR jsonb_typeof(step -> 'reasonCode') <> 'string'
                                OR (step ->> 'reasonCode') !~ '^[A-Z][A-Z0-9_]{1,39}$') THEN
      RETURN format('step %s (%s): a reason code (capitals, digits and _) belongs to a manual change, a discount or a net typed', i, kind);
    END IF;
    IF kind = 'MANUAL' AND NOT step ? 'reasonCode' THEN
      RETURN format('step %s: a manual change of the price names its reason code (SAL-175)', i);
    END IF;
    IF step ? 'sizes' AND kind <> 'SIZE_SURCHARGE' THEN
      RETURN format('step %s (%s): sizes belong to a size surcharge', i, kind);
    END IF;
    IF step ? 'pct' THEN
      pct := "factory_sales_pricing_decimal"(step -> 'pct', 4);
      IF kind NOT IN ('BREAK', 'OPTION', 'DISCOUNT') OR pct IS NULL OR pct = 0 OR pct < -100 OR pct > 1000
         OR (kind = 'DISCOUNT' AND (pct <= 0 OR pct > 100)) THEN
        RETURN format('step %s (%s): a percent belongs to a break, an option (-100 to 1000, never 0) or a discount (above 0, at most 100), with up to 4 decimals', i, kind);
      END IF;
    ELSIF kind = 'DISCOUNT' THEN
      RETURN format('step %s: a discount says its percent', i);
    END IF;

    IF i = 1 THEN
      IF kind NOT IN ('LIST', 'SUGGESTED', 'MANUAL') THEN
        RETURN 'the waterfall starts with LIST (the list price), SUGGESTED (from the cost) or MANUAL (typed)';
      END IF;
      IF step ? 'delta' OR step ? 'pct' THEN
        RETURN format('step 1 (%s) is the start: a unit price, no change', kind);
      END IF;
      price := "factory_sales_pricing_decimal"(step -> 'unitPrice', 6);
      IF price IS NULL OR price < 0 THEN
        RETURN format('step 1 (%s): its unit price is a decimal string of 0 or more, up to 6 decimals', kind);
      END IF;
      IF kind = 'LIST' AND list_price IS NOT NULL AND price <> list_price THEN
        RETURN format('step 1 (LIST) starts at %s, not at the line''s list price %s', price, list_price);
      END IF;
      running := price;
    ELSIF i = n THEN
      IF kind <> 'NET' THEN
        RETURN format('the last step (%s) is NET: the unit price the steps reach', kind);
      END IF;
      -- Its reason: the net was typed, and is just what the steps make.
      IF step ? 'delta' OR step ? 'pct' THEN
        RETURN 'NET is the result: a unit price, no change';
      END IF;
      price := "factory_sales_pricing_decimal"(step -> 'unitPrice', 6);
      IF price IS NULL OR price <> running THEN
        RETURN format('NET says %s but the steps reach %s', coalesce(step ->> 'unitPrice', 'nothing'), running);
      END IF;
      IF unit_price IS NULL OR price <> unit_price THEN
        RETURN format('NET %s is not the line''s unit price %s', price, coalesce(unit_price::text, 'none'));
      END IF;
    ELSE
      IF kind IN ('LIST', 'SUGGESTED', 'NET') THEN
        RETURN format('step %s is %s: only the first step is the start and only the last is NET', i, kind);
      END IF;
      IF kind = 'SIZE_SURCHARGE' AND NOT step ? 'delta' THEN
        IF step ? 'unitPrice' OR NOT step ? 'sizes' OR jsonb_typeof(step -> 'sizes') <> 'object' THEN
          RETURN format('step %s (SIZE_SURCHARGE): what it adds per size, beside the running price (no delta, no unit price)', i);
        END IF;
        sizes := 0;
        FOR entry IN SELECT e.key, e.value FROM jsonb_each(step -> 'sizes') AS e LOOP
          sizes := sizes + 1;
          change := "factory_sales_pricing_decimal"(entry.value, 6);
          IF NOT "factory_sales_pricing_size_ok"(entry.key) OR change IS NULL OR change = 0 THEN
            RETURN format('step %s (SIZE_SURCHARGE): size "%s" adds a decimal string, never 0', i, left(entry.key, 60));
          END IF;
        END LOOP;
        IF sizes = 0 OR sizes > 100 THEN
          RETURN format('step %s (SIZE_SURCHARGE) names 1 to 100 sizes', i);
        END IF;
      ELSE
        change := "factory_sales_pricing_decimal"(step -> 'delta', 6);
        price := "factory_sales_pricing_decimal"(step -> 'unitPrice', 6);
        IF kind = 'SIZE_SURCHARGE' THEN
          sizes := 0;
          IF jsonb_typeof(step -> 'sizes') = 'object' THEN
            FOR entry IN SELECT e.key, e.value FROM jsonb_each(step -> 'sizes') AS e LOOP
              sizes := sizes + CASE WHEN "factory_sales_pricing_size_ok"(entry.key) AND "factory_sales_pricing_decimal"(entry.value, 6) = change THEN 1 ELSE 2 END;
            END LOOP;
          END IF;
          IF sizes <> 1 THEN
            RETURN format('step %s (SIZE_SURCHARGE): as a change of the price it names its one size, with the same figure', i);
          END IF;
        END IF;
        IF change IS NULL OR change = 0 THEN
          RETURN format('step %s (%s): its delta is a decimal string, never 0', i, kind);
        END IF;
        IF price IS NULL OR price < 0 OR price <> running + change THEN
          RETURN format('step %s (%s): %s %s %s makes %s, not %s', i, kind, running, CASE WHEN change < 0 THEN '-' ELSE '+' END, abs(change), running + change, coalesce(step ->> 'unitPrice', 'nothing'));
        END IF;
        running := price;
      END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END
$$;
