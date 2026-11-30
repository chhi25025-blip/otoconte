import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BoardTab,
  WebMcpHandlers,
  WebMcpToolDefinition,
  getModelContext,
  registerOtoConteWebMcpTools,
} from '../webMcp';
import { createInitialSampleProjects } from '../generator';

describe('OtoConte WebMCP integration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createMockHandlers(): WebMcpHandlers {
    const sample = createInitialSampleProjects()[0];
    let currentTab: BoardTab = 'compose';

    return {
      getActiveProject: () => sample,
      getSelectedShotId: () => sample.shots[0].id,
      getBoardTab: () => currentTab,
      updateShotByIndex: vi.fn((idx, patch) => ({
        ok: true,
        message: `updated #${idx} ${JSON.stringify(patch)}`,
      })),
      swapShotByIndex: vi.fn((idx) => ({
        ok: true,
        message: `swapped #${idx}`,
      })),
      regenerateStoryboard: vi.fn(() => ({
        ok: true,
        message: 'regenerated',
      })),
      setPlayhead: vi.fn((sec, play) => ({
        ok: true,
        message: `playhead ${sec} ${play}`,
      })),
      splitShotAt: vi.fn((sec) => ({
        ok: true,
        message: `split at ${sec}`,
      })),
      switchBoardTab: vi.fn((tab) => {
        currentTab = tab;
        return { ok: true, message: `switched to ${tab}` };
      }),
      replaceAllShots: vi.fn(() => ({
        ok: true,
        message: 'replaced',
      })),
    };
  }

  it('gracefully falls back when browser does not support WebMCP', () => {
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', {});

    expect(getModelContext()).toBeNull();
    const res = registerOtoConteWebMcpTools(createMockHandlers());
    expect(res.supported).toBe(false);
    expect(res.toolNames.length).toBe(8);
    expect(() => res.cleanup()).not.toThrow();
  });

  it('registers all 8 tools on document.modelContext, executes them, and unregisters on cleanup', async () => {
    const registered = new Map<string, WebMcpToolDefinition>();
    const unregisterSpy = vi.fn((name: string) => {
      registered.delete(name);
    });

    vi.stubGlobal('document', {
      modelContext: {
        registerTool: vi.fn((tool: WebMcpToolDefinition) => {
          registered.set(tool.name, tool);
        }),
        unregisterTool: unregisterSpy,
      },
    });
    vi.stubGlobal('navigator', {});

    const handlers = createMockHandlers();
    const res = registerOtoConteWebMcpTools(handlers);

    expect(res.supported).toBe(true);
    expect(registered.size).toBe(8);
    expect(registered.has('get_storyboard')).toBe(true);
    expect(registered.has('update_shot')).toBe(true);
    expect(registered.has('regenerate_storyboard')).toBe(true);

    // get_storyboard の実行確認
    const boardOutput = await registered.get('get_storyboard')!.execute({});
    const parsedBoard = JSON.parse(boardOutput.content[0].text);
    expect(parsedBoard.ok).toBe(true);
    expect(parsedBoard.shots.length).toBeGreaterThanOrEqual(5);

    // update_shot の実行確認
    await registered.get('update_shot')!.execute({
      shotIndex: 2,
      shotSize: '超寄り',
      focalLength: '85mm',
    });
    expect(handlers.updateShotByIndex).toHaveBeenCalledWith(2, {
      shotSize: '超寄り',
      focalLength: '85mm',
    });

    // クリーンアップで全ツール解除されること
    res.cleanup();
    expect(unregisterSpy).toHaveBeenCalledTimes(8);
    expect(registered.size).toBe(0);
  });

  it('falls back to navigator.modelContext when document.modelContext is absent', () => {
    const registerSpy = vi.fn();
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', {
      modelContext: { registerTool: registerSpy },
    });

    const res = registerOtoConteWebMcpTools(createMockHandlers());
    expect(res.supported).toBe(true);
    expect(registerSpy).toHaveBeenCalledTimes(8);
  });
});
