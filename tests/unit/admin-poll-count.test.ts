import { expect, it, vi } from "vitest";
import { PollsService } from "@/lib/api/polls";

const { select, order } = vi.hoisted(() => ({ select: vi.fn(), order: vi.fn() }));
vi.mock("@/lib/supabase", () => ({
    supabase: { from: () => ({ select }) },
}));

it("cuenta los votos registrados incluso en consultas cerradas con opciones desactualizadas", async () => {
    select.mockReturnValue({ order });
    order.mockResolvedValue({
        data: [
            { id: "F07", status: "closed", poll_options: [{ votes: 0, option_count: [{ count: 1 }] }, { votes: 10, option_count: [{ count: 0 }] }], vote_count: [{ count: 1 }] },
            { id: "vacía", poll_options: [{ votes: 3 }], vote_count: [{ count: 0 }] },
            { id: "grande", vote_count: [{ count: 1200 }] },
        ],
        error: null,
    });
    const polls = await PollsService.getAllWithOptions();
    expect(select).toHaveBeenCalledWith(expect.stringContaining("vote_count:poll_votes(count)"));
    expect(polls[0].poll_options?.map(option => option.votes)).toEqual([1, 0]);
    expect(polls.map(poll => poll.totalVotes)).toEqual([1, 0, 1200]);
    expect(polls.reduce((sum, poll) => sum + poll.totalVotes, 0)).toBe(1201);
});
