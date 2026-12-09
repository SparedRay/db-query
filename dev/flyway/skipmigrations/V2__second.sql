-- V2 and V4 are the ones the plan records without running. If either of these
-- ever runs, its table appears and the test fails — which is the only proof
-- that `-skipExecutingMigrations` did what it says.
CREATE TABLE skip_two (id INT PRIMARY KEY);
