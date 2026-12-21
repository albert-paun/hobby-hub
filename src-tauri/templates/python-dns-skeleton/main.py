"""Look up a domain's IPv4 address by sending a DNS query by hand.

DNS (the internet's phone book) turns names like example.com into IP
addresses. The query is a few bytes sent over UDP to port 53.
"""
import random
import socket
import struct
import sys

DNS_SERVER = ("8.8.8.8", 53)
TYPE_A = 1  # an IPv4 address record
CLASS_IN = 1  # the internet class, the only one in use


def build_query(name: str) -> bytes:
    """A DNS question asking for the A record of `name`."""
    query_id = random.randint(0, 0xFFFF)
    flags = 0x0100  # "recursion desired": the server does the whole lookup
    # "!HHHHHH" = six 2-byte unsigned numbers in network byte order (big-endian):
    # id, flags, questions, answers, authority records, additional records.
    header = struct.pack("!HHHHHH", query_id, flags, 1, 0, 0, 0)
    # The name is written as length-prefixed labels: 7example3com0
    qname = b"".join(bytes([len(part)]) + part.encode("ascii") for part in name.split("."))
    qname += b"\x00"
    question = qname + struct.pack("!HH", TYPE_A, CLASS_IN)
    return header + question


def main() -> None:
    name = sys.argv[1] if len(sys.argv) > 1 else "example.com"
    print("Hello from Hobby Hub!")
    query = build_query(name)
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(5)
    try:
        sock.sendto(query, DNS_SERVER)
        reply, _ = sock.recvfrom(512)
    except OSError as err:
        print(f"No reply from {DNS_SERVER[0]}: {err}")
        print("The network may block outside DNS servers. Try another network.")
        return
    finally:
        sock.close()
    print(f"Got {len(reply)} bytes back for {name}")

    # TODO 1: unpack the 12-byte header with struct.unpack("!HHHHHH", reply[:12])
    #         and print the answer count (the fourth number).
    # TODO 2: the first answer starts right after the question you sent, at
    #         offset len(query). Skip its 2-byte name pointer, then unpack
    #         type, class, TTL and data length with "!HHIH".
    # TODO 3: the next 4 bytes are the address. Join them with dots and print it.


if __name__ == "__main__":
    main()
