SELECT month, ROUND(SUM(amount), 2) AS total
FROM sales
GROUP BY month
ORDER BY month;
