# Implementing Conway's Game of Life

## Design

Before we dive in, we have some design choices to consider.

### Infinite Universe

The Game of Life is played in an infinite universe, but we do not have infinite
memory and compute power. Working around this rather annoying limitation usually
comes in one of three flavors:

1. Keep track of which subset of the universe has interesting things happening,
   and expand this region as needed. In the worst case, this expansion is
   unbounded and the implementation will get slower and slower and eventually
   run out of memory.

2. Create a fixed-size universe, where cells on the edges have fewer neighbors
   than cells in the middle. The downside with this approach is that infinite
   patterns, like gliders, that reach the end of the universe are snuffed out.

3. Create a fixed-size, periodic universe, where cells on the edges have
   neighbors that wrap around to the other side of the universe. Because
   neighbors wrap around the edges of the universe, gliders can keep running
   forever.

We will implement the third option.

### Interfacing Rust and JavaScript

> ⚡ This is one of the most important concepts to understand and take away from
> this tutorial!

JavaScript's garbage-collected heap — where `Object`s, `Array`s, and DOM nodes
are allocated — is distinct from WebAssembly's linear memory space, where our
Rust values live. WebAssembly currently has no direct access to the
garbage-collected heap (as of April 2018, this is expected to change with the
["Interface Types" proposal][interface-types]). JavaScript, on the other hand, can
read and write to the WebAssembly linear memory space, but only as an
[`ArrayBuffer`][array-buf] of scalar values (`u8`, `i32`, `f64`,
etc...). WebAssembly functions also take and return scalar values. These are the
building blocks from which all WebAssembly and JavaScript communication is
constituted.

[interface-types]: https://github.com/WebAssembly/interface-types/blob/master/proposals/interface-types/Explainer.md
[array-buf]: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/ArrayBuffer

`wasm_bindgen` defines a common understanding of how to work with compound
structures across this boundary. It involves boxing Rust structures, and
wrapping the pointer in a JavaScript class for usability, or indexing into a
table of JavaScript objects from Rust. `wasm_bindgen` is very convenient, but it
does not remove the need to consider our data representation, and what values
and structures are passed across this boundary. Instead, think of it as a tool
for implementing the interface design you choose.

When designing an interface between WebAssembly and JavaScript, we want to
optimize for the following properties:

1. **Minimizing copying into and out of the WebAssembly linear memory.**
   Unnecessary copies impose unnecessary overhead.

2. **Minimizing serializing and deserializing.** Similar to copies, serializing
   and deserializing also imposes overhead, and often imposes copying as
   well. If we can pass opaque handles to a data structure — instead of
   serializing it on one side, copying it into some known location in the
   WebAssembly linear memory, and deserializing on the other side — we can often
   reduce a lot of overhead. `wasm_bindgen` helps us define and work with opaque
   handles to JavaScript `Object`s or boxed Rust structures.

As a general rule of thumb, a good JavaScript↔WebAssembly interface design is
often one where large, long-lived data structures are implemented as Rust types
that live in the WebAssembly linear memory, and are exposed to JavaScript as
opaque handles. JavaScript calls exported WebAssembly functions that take these
opaque handles, transform their data, perform heavy computations, query the
data, and ultimately return a small, copy-able result. By only returning the
small result of the computation, we avoid copying and/or serializing everything
back and forth between the JavaScript garbage-collected heap and the WebAssembly
linear memory.

### Interfacing Rust and JavaScript in our Game of Life

Let's start by enumerating some hazards to avoid. We don't want to copy the
whole universe into and out of the WebAssembly linear memory on every tick. We
do not want to allocate objects for every cell in the universe, nor do we want
to impose a cross-boundary call to read and write each cell.

Where does this leave us? We can represent the universe as a flat array that
lives in the WebAssembly linear memory, and has a byte for each cell. `0` is a
dead cell and `1` is a live cell.

Here is what a 4 by 4 universe looks like in memory:

![Screenshot of a 4 by 4 universe](data:image/png;base64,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)

To find the array index of the cell at a given row and column in the universe,
we can use this formula:

```text
index(row, column, universe) = row * width(universe) + column
```

We have several ways of exposing the universe's cells to JavaScript. To begin,
we will implement [`std::fmt::Display`][`Display`] for `Universe`, which we can
use to generate a Rust `String` of the cells rendered as text characters. This
Rust String is then copied from the WebAssembly linear memory into a JavaScript
String in the JavaScript's garbage-collected heap, and is then displayed by
setting HTML `textContent`. Later in the chapter, we'll evolve this
implementation to avoid copying the universe's cells between heaps and to render
to `<canvas>`.

*Another viable design alternative would be for Rust to return a list of every
cell that changed states after each tick, instead of exposing the whole universe
to JavaScript. This way, JavaScript wouldn't need to iterate over the whole
universe when rendering, only the relevant subset. The trade off is that this
delta-based design is slightly more difficult to implement.*

## Rust Implementation

In the last chapter, we cloned an initial project template. We will modify that
project template now.

Let's begin by removing the `alert` import and `greet` function from
`wasm-game-of-life/src/lib.rs`, and replacing them with a type definition for
cells:

```rust
#[wasm_bindgen]
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Cell {
    Dead = 0,
    Alive = 1,
}
```

It is important that we have `#[repr(u8)]`, so that each cell is represented as
a single byte. It is also important that the `Dead` variant is `0` and that the
`Alive` variant is `1`, so that we can easily count a cell's live neighbors with
addition.

Next, let's define the universe. The universe has a width and a height, and a
vector of cells of length `width * height`.

```rust
#[wasm_bindgen]
pub struct Universe {
    width: u32,
    height: u32,
    cells: Vec<Cell>,
}
```

To access the cell at a given row and column, we translate the row and column
into an index into the cells vector, as described earlier:

```rust
impl Universe {
    fn get_index(&self, row: u32, column: u32) -> usize {
        (row * self.width + column) as usize
    }

    // ...
}
```

In order to calculate the next state of a cell, we need to get a count of how
many of its neighbors are alive. Let's write a `live_neighbor_count` method to
do just that!

```rust
impl Universe {
    // ...

    fn live_neighbor_count(&self, row: u32, column: u32) -> u8 {
        let mut count = 0;
        for delta_row in [self.height - 1, 0, 1].iter().cloned() {
            for delta_col in [self.width - 1, 0, 1].iter().cloned() {
                if delta_row == 0 && delta_col == 0 {
                    continue;
                }

                let neighbor_row = (row + delta_row) % self.height;
                let neighbor_col = (column + delta_col) % self.width;
                let idx = self.get_index(neighbor_row, neighbor_col);
                count += self.cells[idx] as u8;
            }
        }
        count
    }
}
```

The `live_neighbor_count` method uses deltas and modulo to avoid special casing
the edges of the universe with `if`s. When applying a delta of `-1`, we *add*
`self.height - 1` and let the modulo do its thing, rather than attempting to
subtract `1`. `row` and `column` can be `0`, and if we attempted to subtract `1`
from them, there would be an unsigned integer underflow.

Now we have everything we need to compute the next generation from the current
one! Each of the Game's rules follows a straightforward translation into a
condition on a `match` expression. Additionally, because we want JavaScript to
control when ticks happen, we will put this method inside a `#[wasm_bindgen]`
block, so that it gets exposed to JavaScript.

```rust
/// Public methods, exported to JavaScript.
#[wasm_bindgen]
impl Universe {
    pub fn tick(&mut self) {
        let mut next = self.cells.clone();

        for row in 0..self.height {
            for col in 0..self.width {
                let idx = self.get_index(row, col);
                let cell = self.cells[idx];
                let live_neighbors = self.live_neighbor_count(row, col);

                let next_cell = match (cell, live_neighbors) {
                    // Rule 1: Any live cell with fewer than two live neighbours
                    // dies, as if caused by underpopulation.
                    (Cell::Alive, x) if x < 2 => Cell::Dead,
                    // Rule 2: Any live cell with two or three live neighbours
                    // lives on to the next generation.
                    (Cell::Alive, 2) | (Cell::Alive, 3) => Cell::Alive,
                    // Rule 3: Any live cell with more than three live
                    // neighbours dies, as if by overpopulation.
                    (Cell::Alive, x) if x > 3 => Cell::Dead,
                    // Rule 4: Any dead cell with exactly three live neighbours
                    // becomes a live cell, as if by reproduction.
                    (Cell::Dead, 3) => Cell::Alive,
                    // All other cells remain in the same state.
                    (otherwise, _) => otherwise,
                };

                next[idx] = next_cell;
            }
        }

        self.cells = next;
    }

    // ...
}
```

So far, the state of the universe is represented as a vector of cells. To make
this human readable, let's implement a basic text renderer. The idea is to write
the universe line by line as text, and for each cell that is alive, print the
Unicode character `◼` ("black medium square"). For dead cells, we'll print `◻`
(a "white medium square").

By implementing the [`Display`] trait from Rust's standard library, we can add a
way to format a structure in a user-facing manner. This will also automatically
give us a [`to_string`] method.

[`Display`]: https://doc.rust-lang.org/1.25.0/std/fmt/trait.Display.html
[`to_string`]: https://doc.rust-lang.org/1.25.0/std/string/trait.ToString.html

```rust
use std::fmt;

impl fmt::Display for Universe {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        for line in self.cells.as_slice().chunks(self.width as usize) {
            for &cell in line {
                let symbol = if cell == Cell::Dead { '◻' } else { '◼' };
                write!(f, "{}", symbol)?;
            }
            write!(f, "\n")?;
        }

        Ok(())
    }
}
```

Finally, we define a constructor that initializes the universe with an
interesting pattern of live and dead cells, as well as a `render` method:

```rust
/// Public methods, exported to JavaScript.
#[wasm_bindgen]
impl Universe {
    // ...

    pub fn new() -> Universe {
        let width = 64;
        let height = 64;

        let cells = (0..width * height)
            .map(|i| {
                if i % 2 == 0 || i % 7 == 0 {
                    Cell::Alive
                } else {
                    Cell::Dead
                }
            })
            .collect();

        Universe {
            width,
            height,
            cells,
        }
    }

    pub fn render(&self) -> String {
        self.to_string()
    }
}
```

With that, the Rust half of our Game of Life implementation is complete!

Recompile it to WebAssembly by running `wasm-pack build` within the
`wasm-game-of-life` directory.

## Rendering with JavaScript

First, let's add a `<pre>` element to `wasm-game-of-life/www/index.html` to
render the universe into, just above the `<script>` tag:

```html
<body>
  <pre id="game-of-life-canvas"></pre>
  <script src="./bootstrap.js"></script>
</body>
```

Additionally, we want the `<pre>` centered in the middle of the Web page. We can
use CSS flex boxes to accomplish this task. Add the following `<style>` tag
inside `wasm-game-of-life/www/index.html`'s `<head>`:

```html
<style>
  body {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
  }
</style>
```

At the top of `wasm-game-of-life/www/index.js`, let's fix our import to bring in
the `Universe` rather than the old `greet` function:

```js
import { Universe } from "wasm-game-of-life";
```

Also, let's get that `<pre>` element we just added and instantiate a new
universe:

```js
const pre = document.getElementById("game-of-life-canvas");
const universe = Universe.new();
```

The JavaScript runs in [a `requestAnimationFrame`
loop][requestAnimationFrame]. On each iteration, it draws the current universe
to the `<pre>`, and then calls `Universe::tick`.

[requestAnimationFrame]: https://developer.mozilla.org/en-US/docs/Web/API/window/requestAnimationFrame

```js
const renderLoop = () => {
  pre.textContent = universe.render();
  universe.tick();

  requestAnimationFrame(renderLoop);
};
```

To start the rendering process, all we have to do is make the initial call for
the first iteration of the rendering loop:

```js
requestAnimationFrame(renderLoop);
```

Make sure your development server is still running (run `npm run start` inside
`wasm-game-of-life/www`) and this is what
[http://localhost:8080/](http://localhost:8080/) should look like:

[![Screenshot of the Game of Life implementation with text rendering](data:image/png;base64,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)](https://rustwasm.github.io/docs/book/images/game-of-life/initial-game-of-life-pre.png)

## Rendering to Canvas Directly from Memory

Generating (and allocating) a `String` in Rust and then having `wasm-bindgen`
convert it to a valid JavaScript string makes unnecessary copies of the
universe's cells. As the JavaScript code already knows the width and
height of the universe, and can read WebAssembly's linear memory that make up
the cells directly, we'll modify the `render` method to return a pointer to the
start of the cells array.

Also, instead of rendering Unicode text, we'll switch to using the [Canvas
API]. We will use this design in the rest of the tutorial.

[Canvas API]: https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API

Inside `wasm-game-of-life/www/index.html`, let's replace the `<pre>` we added
earlier with a `<canvas>` we will render into (it too should be within the
`<body>`, before the `<script>` that loads our JavaScript):

```html
<body>
  <canvas id="game-of-life-canvas"></canvas>
  <script src='./bootstrap.js'></script>
</body>
```

To get the necessary information from the Rust implementation, we'll need to add
some more getter functions for a universe's width, height, and pointer to its
cells array. All of these are exposed to JavaScript as well. Make these
additions to `wasm-game-of-life/src/lib.rs`:

```rust
/// Public methods, exported to JavaScript.
#[wasm_bindgen]
impl Universe {
    // ...

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn cells(&self) -> *const Cell {
        self.cells.as_ptr()
    }
}
```

Next, in `wasm-game-of-life/www/index.js`, let's also import `Cell` from
`wasm-game-of-life`, and define some constants that we will use when rendering
to the canvas:

```js
import { Universe, Cell } from "wasm-game-of-life";

const CELL_SIZE = 5; // px
const GRID_COLOR = "#CCCCCC";
const DEAD_COLOR = "#FFFFFF";
const ALIVE_COLOR = "#000000";
```

Now, let's rewrite the rest of this JavaScript code to no longer write to the
`<pre>`'s `textContent` but instead draw to the `<canvas>`:

```js
// Construct the universe, and get its width and height.
const universe = Universe.new();
const width = universe.width();
const height = universe.height();

// Give the canvas room for all of our cells and a 1px border
// around each of them.
const canvas = document.getElementById("game-of-life-canvas");
canvas.height = (CELL_SIZE + 1) * height + 1;
canvas.width = (CELL_SIZE + 1) * width + 1;

const ctx = canvas.getContext('2d');

const renderLoop = () => {
  universe.tick();

  drawGrid();
  drawCells();

  requestAnimationFrame(renderLoop);
};
```

To draw the grid between cells, we draw a set of equally-spaced horizontal
lines, and a set of equally-spaced vertical lines. These lines criss-cross to
form the grid.

```js
const drawGrid = () => {
  ctx.beginPath();
  ctx.strokeStyle = GRID_COLOR;

  // Vertical lines.
  for (let i = 0; i <= width; i++) {
    ctx.moveTo(i * (CELL_SIZE + 1) + 1, 0);
    ctx.lineTo(i * (CELL_SIZE + 1) + 1, (CELL_SIZE + 1) * height + 1);
  }

  // Horizontal lines.
  for (let j = 0; j <= height; j++) {
    ctx.moveTo(0,                           j * (CELL_SIZE + 1) + 1);
    ctx.lineTo((CELL_SIZE + 1) * width + 1, j * (CELL_SIZE + 1) + 1);
  }

  ctx.stroke();
};
```

We can directly access WebAssembly's linear memory via `memory`, which is
defined in the raw wasm module `wasm_game_of_life_bg`. To draw the cells, we
get a pointer to the universe's cells, construct a `Uint8Array` overlaying the
cells buffer, iterate over each cell, and draw a white or black rectangle
depending on whether the cell is dead or alive, respectively. By working with
pointers and overlays, we avoid copying the cells across the boundary on every
tick.

```js
// Import the WebAssembly memory at the top of the file.
import { memory } from "wasm-game-of-life/wasm_game_of_life_bg";

// ...

const getIndex = (row, column) => {
  return row * width + column;
};

const drawCells = () => {
  const cellsPtr = universe.cells();
  const cells = new Uint8Array(memory.buffer, cellsPtr, width * height);

  ctx.beginPath();

  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const idx = getIndex(row, col);

      ctx.fillStyle = cells[idx] === Cell.Dead
        ? DEAD_COLOR
        : ALIVE_COLOR;

      ctx.fillRect(
        col * (CELL_SIZE + 1) + 1,
        row * (CELL_SIZE + 1) + 1,
        CELL_SIZE,
        CELL_SIZE
      );
    }
  }

  ctx.stroke();
};
```

To start the rendering process, we'll use the same code as above to start the
first iteration of the rendering loop:

```js
drawGrid();
drawCells();
requestAnimationFrame(renderLoop);
```

Note that we call `drawGrid()` and `drawCells()` here _before_ we call
`requestAnimationFrame()`. The reason we do this is so that the _initial_ state
of the universe is drawn before we make modifications. If we instead simply
called `requestAnimationFrame(renderLoop)`, we'd end up with a situation where
the first frame that was drawn would actually be _after_ the first call to
`universe.tick()`, which is the second "tick" of the life of these cells.

## It Works!

Rebuild the WebAssembly and bindings glue by running this command from within
the root `wasm-game-of-life` directory:

```
wasm-pack build
```

Make sure your development server is still running. If it isn't, start it again
from within the `wasm-game-of-life/www` directory:

```
npm run start
```

If you refresh [http://localhost:8080/](http://localhost:8080/), you should be
greeted with an exciting display of life!

[![Screenshot of the Game of Life implementation](data:image/png;base64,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yy8f36oHRY/HI6npA2pdXZ1OnWp+e/n5+Ro9erQ++OADxcbG6aOPPtLGjRt08cWjdPLkSZWXl2vXrl3q1auXnnjiCT322GN68smnVFpaotWrV/m286tf3aNLLx2rKVOuVW7uIs2dO1evvvpa0NehsHCnxoy5JIjrHKm6OlnuX0SE54y3Z5cuXXX//ffrnnvu0ZIlL2n//v2SpJMnT/Iaf4g0fE1fOr3sn5u72M7dAtAKkVFRiu/cWQcOlvhe09+3f79iOnVSZFSUalv5Eqmrlvpborh4rySPMjIyLE/nHfCNv/7yyy8VGRmpjIxBvu9FRERoyJAh+vTT3c1uKz9/vS6++GKNHTtOGzZslCRt3PhvjR59sS65ZIzWratf5h858kJ99tnneumll7Vnz5c6ceJEk22tX5+vO++8U/PmzdOMGTNafL1bKzk5WT179tQnn3xiuX979hR9deTffMlRkubOnas33liuN998SzNm3O7L58x5WEeOHAnr9TBBw6G/aFGu37J/c21/AM7Wu1+6IqOi1LNHD0295mpNveZq9ezRQxGRkUrrm97q7Ro3+MvLy7V06VLNnDlTffv2U1RUlDIyMnyvYUvSiRMndN55g3zDvuHXZWVleuON5Zo5c6bS0nqrU6dO+ulP79CpU6e0atWqZi9zx44dqqys1A03XK8NGzZIkrZs2ayUlO6aMGGC1q+vH/yHDpVpwID+ysgYpC5duuinP73Dt43IyEh97WtfV2JiJ5111lnq06e3jh4Nz7AcPXqUOnXqpOTkZN19913asWO7duzYYbl/paWlWrNmjX75y1+oW7duiouL1ahRWUpOPqvBaQ5Jqv+wpa9//esaPLj+7Shdupyl2NjYsFwXU9S/T7/pa/oNh//EiRNs3EMAwYqMilLvtDRNveZq3X/ffbr/vvs09Zqr1TstTVHRrV+wN27wS/VvsduyZbMee+xRLV/+hu6//z7163f69fCnn35aN944TT/5SU6zX//+97/X1q3b9Kc/PaF//vMFpaamKifnJ5bL1fn563XWWWepoKBAklRTU6tNm95RQkKC3n33PUnSxo0b9eKL/9ITTzyhZ575q8rLj/lex+nSpYu+972r9cILLygvb4mGDj1fs2aF53PQe/furYULF2jx4lxFRkZo5syZZ9w/Sfrd72brwIEDevbZv+nll1/Wrbfequ7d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)](https://rustwasm.github.io/docs/book/images/game-of-life/initial-game-of-life.png)

As an aside, there is also a really neat algorithm for implementing the Game of
Life called [hashlife](https://en.wikipedia.org/wiki/Hashlife). It uses
aggressive memoizing and can actually get *exponentially faster* to compute
future generations the longer it runs! Given that, you might be wondering why we
didn't implement hashlife in this tutorial. It is out of scope for this text,
where we are focusing on Rust and WebAssembly integration, but we highly
encourage you to go learn about hashlife on your own!

## Exercises

* Initialize the universe with a single space ship.

* Instead of hard-coding the initial universe, generate a random one, where each
  cell has a fifty-fifty chance of being alive or dead.

  *Hint: use [the `js-sys` crate](https://crates.io/crates/js-sys) to import
  [the `Math.random` JavaScript
  function](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Math/random).*

  <details>
    <summary>Answer</summary>
    *First, add `js-sys` as a dependency in `wasm-game-of-life/Cargo.toml`:*

    ```toml
    # ...
    [dependencies]
    js-sys = "0.3"
    # ...
    ```

    *Then, use the `js_sys::Math::random` function to flip a coin:*

    ```rust
    extern crate js_sys;

    // ...

    if js_sys::Math::random() < 0.5 {
        // Alive...
    } else {
        // Dead...
    }
    ```
  </details>

* Representing each cell with a byte makes iterating over cells easy, but it
  comes at the cost of wasting memory. Each byte is eight bits, but we only
  require a single bit to represent whether each cell is alive or dead. Refactor
  the data representation so that each cell uses only a single bit of space.

  <details>
    <summary>Answer</summary>

    In Rust, you can use [the `fixedbitset` crate and its `FixedBitSet`
    type](https://crates.io/crates/fixedbitset) to represent cells instead of
    `Vec<Cell>`:

    ```rust
    // Make sure you also added the dependency to Cargo.toml!
    extern crate fixedbitset;
    use fixedbitset::FixedBitSet;

    // ...

    #[wasm_bindgen]
    pub struct Universe {
        width: u32,
        height: u32,
        cells: FixedBitSet,
    }
    ```

    The Universe constructor can be adjusted the following way:

    ```rust
    pub fn new() -> Universe {
        let width = 64;
        let height = 64;

        let size = (width * height) as usize;
        let mut cells = FixedBitSet::with_capacity(size);

        for i in 0..size {
            cells.set(i, i % 2 == 0 || i % 7 == 0);
        }

        Universe {
            width,
            height,
            cells,
        }
    }
    ```

    To update a cell in the next tick of the universe, we use the `set` method
    of `FixedBitSet`:

    ```rust
    next.set(idx, match (cell, live_neighbors) {
        (true, x) if x < 2 => false,
        (true, 2) | (true, 3) => true,
        (true, x) if x > 3 => false,
        (false, 3) => true,
        (otherwise, _) => otherwise
    });
    ```

    To pass a pointer to the start of the bits to JavaScript, you can convert
    the `FixedBitSet` to a slice and then convert the slice to a pointer:

    ```rust
    #[wasm_bindgen]
    impl Universe {
        // ...

        pub fn cells(&self) -> *const u32 {
            self.cells.as_slice().as_ptr()
        }
    }
    ```

    In JavaScript, constructing a `Uint8Array` from Wasm memory is the same as
    before, except that the length of the array is not `width * height` anymore,
    but `width * height / 8` since we have a cell per bit rather than per byte:

    ```js
    const cells = new Uint8Array(memory.buffer, cellsPtr, width * height / 8);
    ```

    Given an index and `Uint8Array`, you can determine whether the
    *n<sup>th</sup>* bit is set with the following function:

    ```js
    const bitIsSet = (n, arr) => {
      const byte = Math.floor(n / 8);
      const mask = 1 << (n % 8);
      return (arr[byte] & mask) === mask;
    };
    ```

    Given all that, the new version of `drawCells` looks like this:

    ```js
    const drawCells = () => {
      const cellsPtr = universe.cells();

      // This is updated!
      const cells = new Uint8Array(memory.buffer, cellsPtr, width * height / 8);

      ctx.beginPath();

      for (let row = 0; row < height; row++) {
        for (let col = 0; col < width; col++) {
          const idx = getIndex(row, col);

          // This is updated!
          ctx.fillStyle = bitIsSet(idx, cells)
            ? ALIVE_COLOR
            : DEAD_COLOR;

          ctx.fillRect(
            col * (CELL_SIZE + 1) + 1,
            row * (CELL_SIZE + 1) + 1,
            CELL_SIZE,
            CELL_SIZE
          );
        }
      }

      ctx.stroke();
    };
    ```

  </details>
