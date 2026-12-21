"""Talk to a language model over plain HTTP, with only the standard library.

Settings come from the terminal, never from this file:
  LLM_API_URL  an OpenAI-compatible chat completions address
  LLM_API_KEY  your API key
  LLM_MODEL    optional model name
"""
import json
import os
import urllib.request

API_URL = os.environ.get("LLM_API_URL")
API_KEY = os.environ.get("LLM_API_KEY")
MODEL = os.environ.get("LLM_MODEL", "gpt-4o-mini")


def ask(messages: list[dict]) -> dict:
    """Send the whole conversation and return the model's reply message."""
    body = {"model": MODEL, "messages": messages}
    # TODO (tool calling): add a "tools" list to body here.
    request = urllib.request.Request(
        API_URL,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {API_KEY}",
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.load(response)
    # print(data) once to see the full JSON the API sends back.
    return data["choices"][0]["message"]


def main() -> None:
    print("Hello from Hobby Hub!")
    if not API_URL or not API_KEY:
        print("LLM_API_URL and LLM_API_KEY are not set in this terminal.")
        print('Set the address:  export LLM_API_URL="https://api.openai.com/v1/chat/completions"')
        print("Set the key:      read -rs LLM_API_KEY && export LLM_API_KEY  (paste it, press Enter)")
        print("Then run this file again.")
        return
    messages: list[dict] = []
    # TODO 1: loop: read a line with input("> ") and stop when it is "quit".
    # TODO 2: append {"role": "user", "content": line} to messages,
    #         call reply = ask(messages), print reply["content"],
    #         and append reply to messages so the model remembers it.
    print(f"Ready to talk to {API_URL} with {len(messages)} messages so far.")


if __name__ == "__main__":
    main()
