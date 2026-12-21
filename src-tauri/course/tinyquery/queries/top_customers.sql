SELECT customer, SUM(amount) AS total
FROM sales
GROUP BY customer
ORDER BY total DESC
LIMIT :n + 1;
