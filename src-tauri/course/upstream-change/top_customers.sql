SELECT customer, ROUND(SUM(amount), 2) AS total
FROM sales
GROUP BY customer
ORDER BY total DESC, customer ASC
LIMIT :n + 1;
