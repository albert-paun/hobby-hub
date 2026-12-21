# DNS lookup by hand
1. `python3 main.py example.com` sends a query to 8.8.8.8 and prints the
   size of the reply.
2. Follow the TODOs in `main.py` to decode the header and the answer.
3. Check your answer against `dig +short example.com`.
Reference: https://implement-dns.wizardzines.com/ and RFC 1035 section 4.
