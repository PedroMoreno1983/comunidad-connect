export function watchPolls(load: () => Promise<void>) {
    let loading = false;
    const refresh = async () => {
        if (loading || document.hidden) return;
        loading = true;
        try {
            await load();
        } finally {
            loading = false;
        }
    };

    void refresh();
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", refresh);
        window.removeEventListener("focus", refresh);
    };
}
