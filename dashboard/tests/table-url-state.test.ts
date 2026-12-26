import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useTableUrlState } from "@/hooks/use-table-url-state";

describe("useTableUrlState", () => {
  it("reads pagination from the URL search object", () => {
    const navigate = vi.fn();
    const { result } = renderHook(() =>
      useTableUrlState({
        search: { page: 3, pageSize: 20 },
        navigate,
        pagination: { defaultPage: 1, defaultPageSize: 10 },
      }),
    );
    expect(result.current.pagination).toEqual({ pageIndex: 2, pageSize: 20 });
  });

  it("writes page and page size changes back to the URL", () => {
    const navigate = vi.fn();
    const { result } = renderHook(() =>
      useTableUrlState({
        search: { page: 1 },
        navigate,
        pagination: { defaultPage: 1, defaultPageSize: 10 },
      }),
    );
    act(() => result.current.onPaginationChange({ pageIndex: 1, pageSize: 25 }));
    expect(navigate).toHaveBeenCalledTimes(1);
    const call = navigate.mock.calls[0]?.[0] as {
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(call.search({ other: "kept" })).toEqual({
      other: "kept",
      page: 2,
      pageSize: 25,
    });
  });

  it("maps a global filter key to the URL and resets the page", () => {
    const navigate = vi.fn();
    const { result } = renderHook(() =>
      useTableUrlState({
        search: { q: "is:open" },
        navigate,
        globalFilter: { key: "q" },
        pagination: { defaultPage: 1, defaultPageSize: 10 },
      }),
    );
    expect(result.current.globalFilter).toBe("is:open");
    act(() => result.current.onGlobalFilterChange?.("  is:open type:bug  "));
    const call = navigate.mock.calls[0]?.[0] as {
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(call.search({ page: 4 })).toEqual({
      page: undefined,
      q: "is:open type:bug",
    });
  });
});
