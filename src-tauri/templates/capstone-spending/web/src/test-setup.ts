import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
// Unmount what each test rendered, so the next test starts on an empty page.
afterEach(cleanup);
