-- A repeatable that READS A TABLE V1 CREATES, which is the shape nearly every
-- real repeatable has: views and procedures over what the versioned
-- migrations built. It is here to pin the ordering rule — a run step applies
-- the repeatables after its own versioned migrations, so this must succeed in
-- a plan that opens with V1.
CREATE OR REPLACE VIEW skip_view AS SELECT id FROM skip_one;
