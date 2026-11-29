-- Mistakes inside statements that the consuming parser checks (HANA-SYN-021 / 023 / 024 / 025).
-- HANA-SYN-024: an operator without its right operand, doubled operators.
SELECT order_id, amount + FROM orders;
SELECT order_id FROM orders WHERE amount = = 100;
SELECT order_id FROM orders WHERE amount * / 2 > 10;
-- HANA-SYN-024: two predicates without AND / OR.
SELECT order_id FROM orders WHERE amount > 100 region = 'EU';
-- HANA-SYN-021: a misspelled AND between two predicates.
SELECT order_id FROM orders WHERE amount > 100 ANDD region = 'EU';
-- HANA-SYN-023: missing commas in an INSERT column list and a VALUES list.
INSERT INTO orders (order_id amount) VALUES (1, 20);
INSERT INTO orders (order_id, amount) VALUES (2 30);
-- HANA-SYN-024: a comma right before the closing parenthesis.
SELECT ROUND(amount, 2,) AS rounded FROM orders;
-- HANA-SYN-025: a WHERE clause without a condition.
DELETE FROM orders WHERE;
-- HANA-SYN-025: a missing ';' between two statements of a block.
DO BEGIN
  DECLARE v_total INT := 0;
  v_total := 1
  v_total := :v_total + 1;
END;
