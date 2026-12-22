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
      createProject: vi.fn((input) => ({
        ok: true,
        message: `created ${input.title}`,
        projectId: 'proj-created',
        shotCount: 6,
      })),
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
      setActorPose: vi.fn(() => ({
        ok: true,
        message: 'pose updated',
      })),
      setSceneProps: vi.fn(() => ({
        ok: true,
        message: 'props updated',
      })),
    };
  }

  it('gracefully falls back when browser does not support WebMCP', () => {
    vi.stubGlobal('document', {});
    vi.stubGlobal('navigator', {});

    expect(getModelContext()).toBeNull();
    const res = registerOtoConteWebMcpTools(createMockHandlers());
    expect(res.supported).toBe(false);
    expect(res.toolNames.length).toBe(11);
    expect(res.toolNames).toContain('create_project');
    expect(res.toolNames).toContain('set_actor_pose');
    expect(res.toolNames).toContain('set_scene_props');
    expect(() => res.cleanup()).not.toThrow();
  });

  it('registers all 11 tools on document.modelContext, executes them, and unregisters on cleanup', async () => {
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
    expect(registered.size).toBe(11);
    expect(registered.has('create_project')).toBe(true);
    expect(registered.has('get_storyboard')).toBe(true);
    expect(registered.has('update_shot')).toBe(true);
    expect(registered.has('regenerate_storyboard')).toBe(true);

    // create_project の実行確認
    const createOutput = await registered.get('create_project')!.execute({
      title: '軽井沢の夕方Vlog',
      locationTags: ['山・高原'],
      timeOfDay: 'sunset',
      cameraLenses: [{ minMm: 70, maxMm: 24 }],
      durationSec: 25,
    });
    const parsedCreate = JSON.parse(createOutput.content[0].text);
    expect(parsedCreate.ok).toBe(true);
    expect(handlers.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '軽井沢の夕方Vlog',
        locationTags: ['山・高原'],
        timeOfDay: 'sunset',
        cameraLenses: [
          { id: 'lens-24-70-0', minMm: 24, maxMm: 70, label: '24-70mm' },
        ],
        durationSec: 25,
      })
    );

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

    // switch_board_tab で practice タブへ切り替えられること
    const switchOutput = await registered.get('switch_board_tab')!.execute({
      tab: 'practice',
    });
    const parsedSwitch = JSON.parse(switchOutput.content[0].text);
    expect(parsedSwitch.ok).toBe(true);
    expect(handlers.switchBoardTab).toHaveBeenCalledWith('practice');

    // set_actor_pose と set_scene_props で「桜を見上げる人」を再現できること
    await registered.get('set_actor_pose')!.execute({
      shotIndex: 1,
      preset: 'looking-up',
      headPitchDeg: -32,
    });
    expect(handlers.setActorPose).toHaveBeenCalledWith(1, {
      preset: 'looking-up',
      headPitchDeg: -32,
    });

    await registered.get('set_scene_props')!.execute({
      shotIndex: 1,
      props: [{ propId: 'sakura-tree', x: 1.2, z: -1.8, scale: 1.2 }],
    });
    expect(handlers.setSceneProps).toHaveBeenCalledWith(1, [
      {
        propId: 'sakura-tree',
        label: undefined,
        x: 1.2,
        y: 0,
        z: -1.8,
        rotationYDeg: 0,
        scale: 1.2,
      },
    ]);

    // クリーンアップで全ツール解除されること
    res.cleanup();
    expect(unregisterSpy).toHaveBeenCalledTimes(11);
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
    expect(registerSpy).toHaveBeenCalledTimes(11);
  });
});
