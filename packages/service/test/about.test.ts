// Settings > About's answer: the places show the home folder as `~` and nothing more of it, and the
// platform reads as a person names it.
import { describe, expect, test } from "vitest";
import { aboutView, platformText, underHome } from "../src/hub/about.ts";

describe("[A7.3.12.settings.about] what the service tells Settings > About", () => {
  test("a place under the home folder starts with ~; one elsewhere stays as it is", () => {
    expect(underHome("C:\\Users\\someone\\.ttasks", "C:\\Users\\someone", "win32")).toBe(
      "~\\.ttasks",
    );
    expect(underHome("c:\\users\\SOMEONE\\.ttasks", "C:\\Users\\someone", "win32")).toBe(
      "~\\.ttasks",
    );
    expect(underHome("/home/someone/.ttasks-backups", "/home/someone", "linux")).toBe(
      "~/.ttasks-backups",
    );
    expect(underHome("/home/someone", "/home/someone", "linux")).toBe("~");
    expect(underHome("/home/someone-else/.ttasks", "/home/someone", "linux")).toBe(
      "/home/someone-else/.ttasks",
    );
    expect(underHome("D:\\TTasks", "C:\\Users\\someone", "win32")).toBe("D:\\TTasks");
    expect(underHome("/opt/ttasks", undefined, "linux")).toBe("/opt/ttasks");
  });

  test("the platform names the system, its release and the processor", () => {
    expect(platformText("win32", "10.0.26100", "x64")).toBe("Windows 10.0.26100 x64");
    expect(platformText("darwin", "24.1.0", "arm64")).toBe("macOS 24.1.0 arm64");
    expect(platformText("freebsd", "14.1", "x64")).toBe("freebsd 14.1 x64");
  });

  test("the view carries the service's build, the monitor's answer and every place", () => {
    const view = aboutView(
      {
        service: { version: "1.2.3", build: "b1" },
        platform: "linux",
        release: "6.8.0",
        arch: "x64",
        home: "/home/someone",
        places: {
          program: "/home/someone/.local/share/ttasks/1.2.3",
          data: "/home/someone/.ttasks",
          backups: "/home/someone/.ttasks-backups",
        },
      },
      { fits: false, problem: { kind: "not_installed", reason: "not_found" } },
    );
    expect(view).toEqual({
      service: { version: "1.2.3", build: "b1" },
      platform: "Linux 6.8.0 x64",
      monitor: { fits: false, problem: { kind: "not_installed", reason: "not_found" } },
      places: {
        program: "~/.local/share/ttasks/1.2.3",
        data: "~/.ttasks",
        backups: "~/.ttasks-backups",
      },
    });
  });
});
