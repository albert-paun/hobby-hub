// window.__TAURI__ exists because tauri.conf.json sets app.withGlobalTauri.
const { invoke } = window.__TAURI__.core;

document.querySelector("#greet-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = document.querySelector("#greet-input").value;
  // invoke() calls the Rust function with the same name in src-tauri/src/lib.rs
  // and waits for its answer.
  document.querySelector("#greet-msg").textContent = await invoke("greet", { name });
});

// TODO: call your own Rust commands here.
