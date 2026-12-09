-- V1 and V3 are the ones the plan runs. Each creates a table named after
-- itself, so "did this really run" is answered by the schema rather than by
-- Flyway's own report of what it did.
CREATE TABLE skip_one (id INT PRIMARY KEY);
