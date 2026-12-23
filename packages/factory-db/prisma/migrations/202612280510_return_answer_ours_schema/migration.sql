-- "We did not order it": a garment of ours that came back with a customer's goods and was never sold to them. It stays with us; no money moves.
ALTER TYPE "ReturnDisposition" ADD VALUE IF NOT EXISTS 'OURS';
