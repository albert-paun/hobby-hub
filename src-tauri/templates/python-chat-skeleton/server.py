"""A chat server on your laptop. Right now it only echoes each line back.

Each client gets its own thread (a function running at the same time as
the others). Connect with: nc 127.0.0.1 7878
"""
import socket
import threading

HOST = "127.0.0.1"  # loopback only: nothing outside this laptop can connect
PORT = 7878

clients: list[socket.socket] = []  # TODO: keep every connected client here
lock = threading.Lock()  # hold this while reading or changing `clients`


def handle(conn: socket.socket, addr: tuple[str, int]) -> None:
    print(f"{addr[0]}:{addr[1]} connected", flush=True)
    with conn:
        # TODO 1: add conn to `clients` (inside `with lock:`).
        conn.sendall(b"Connected. Type a line and press Enter.\n")
        for line in conn.makefile("rb"):
            # TODO 2: instead of echoing, send `line` to every other client.
            conn.sendall(line)
        # TODO 3: remove conn from `clients` when the client leaves.
    print(f"{addr[0]}:{addr[1]} left", flush=True)


def main() -> None:
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((HOST, PORT))
    server.listen()
    print("Hello from Hobby Hub!", flush=True)
    print(f"Listening on {HOST}:{PORT}. Stop with Ctrl+C.", flush=True)
    try:
        while True:
            conn, addr = server.accept()
            threading.Thread(target=handle, args=(conn, addr), daemon=True).start()
    except KeyboardInterrupt:
        print("Stopped.")
    finally:
        server.close()


if __name__ == "__main__":
    main()
