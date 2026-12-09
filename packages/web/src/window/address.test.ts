// Which addresses in a text are of the space on screen, and what each names.
import { describe, expect, test } from "vitest";
import { addressed } from "./address.ts";

const SPACE = "sp_0123456789abcdefghijklmnop";
const HOST = "tasks.example";
const at = (address: string) => addressed(address, SPACE, HOST);

describe("[A7.3.13.web.own-links] an address of the space on screen names its thing", () => {
  test("a task, a page and a project by their own address, on any port of this computer", () => {
    expect(at(`http://127.0.0.1:7713/s/${SPACE}/task/M-14`)).toEqual({ kind: "task", ref: "M-14" });
    expect(at(`http://127.0.0.1:7720/s/${SPACE}/page/M-9/`)).toEqual({ kind: "page", ref: "M-9" });
    expect(at(`http://localhost:51034/s/${SPACE}/project/n_abc`)).toEqual({
      kind: "project",
      ref: "n_abc",
    });
    expect(at(`http://[::1]:7713/s/${SPACE}/task/M-14`)).toEqual({ kind: "task", ref: "M-14" });
  });

  test("the page's own host names its thing at another port too", () => {
    expect(at(`https://tasks.example:8443/s/${SPACE}/task/M-14`)).toEqual({
      kind: "task",
      ref: "M-14",
    });
    expect(at(`https://tasks.example/s/${SPACE}/page/M-9`)).toEqual({ kind: "page", ref: "M-9" });
  });

  test("a window's address names its thing over any page; another place of the space is a place", () => {
    expect(at(`http://127.0.0.1:7713/s/${SPACE}/today?task=M-3`)).toEqual({
      kind: "task",
      ref: "M-3",
    });
    expect(at(`http://127.0.0.1:7713/s/${SPACE}/routines?routine=M-5`)).toEqual({
      kind: "routine",
      ref: "M-5",
    });
    expect(at(`http://127.0.0.1:7713/s/${SPACE}/inbox?project=n_abc&task=M-3`)).toEqual({
      kind: "project",
      ref: "n_abc",
    });
    expect(at(`http://127.0.0.1:7713/s/${SPACE}/project/n_abc/library`)).toEqual({
      kind: "place",
      href: `/s/${SPACE}/project/n_abc/library`,
    });
  });

  test("another space, another computer or another scheme names nothing", () => {
    expect(at(`http://127.0.0.1:7713/s/sp_zzzzzzzzzzzzzzzzzzzzzzzzzz/task/M-14`)).toBeUndefined();
    expect(at(`https://tickets.example/s/${SPACE}/task/M-14`)).toBeUndefined();
    expect(at(`ftp://127.0.0.1/s/${SPACE}/task/M-14`)).toBeUndefined();
    expect(at("http://127.0.0.1:7713/")).toBeUndefined();
    expect(at("not an address")).toBeUndefined();
  });
});
