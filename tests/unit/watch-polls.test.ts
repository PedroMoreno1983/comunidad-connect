import { afterEach, expect, it, vi } from "vitest";
import { watchPolls } from "@/lib/watchPolls";

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it("actualiza sin solapar cargas y pausa el sondeo en segundo plano", async () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal("document", page);
    vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval, clearInterval }));
    const load = vi.fn(async () => {});
    const stop = watchPolls(load);
    window.dispatchEvent(new Event("focus"));
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15000);
    expect(load).toHaveBeenCalledTimes(2);
    page.hidden = true;
    await vi.advanceTimersByTimeAsync(30000);
    expect(load).toHaveBeenCalledTimes(2);
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(load).toHaveBeenCalledTimes(3);
    await Promise.resolve();
    window.dispatchEvent(new Event("focus"));
    expect(load).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(30000);
    window.dispatchEvent(new Event("focus"));
    expect(load).toHaveBeenCalledTimes(4);
});
