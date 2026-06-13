import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Home from "@/app/page";

describe("application scaffold", () => {
  it("renders the Soul FM home page", () => {
    render(<Home />);

    expect(
      screen.getByRole("heading", {
        name: /清晨醒来|通勤路上|日间陪伴|深夜留声/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "开始播放" }),
    ).toBeInTheDocument();
  });
});
