import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  buildPhotoToScenePrompt,
  parsePhotoSceneJson,
} from '../aiSceneImport';
import {
  addForegroundFramingProps,
  addStagePathway,
} from '../studio3dScene';

describe('aiSceneImport & stage path/framing builders', () => {
  it('builds a concise photo-to-scene prompt referencing spot and schema', () => {
    const prompt = buildPhotoToScenePrompt(
      {
        shortTitle: '石段を登る後ろ姿',
        text: '手前の葉越しに',
        spotName: '長谷寺',
      },
      ['神社・お寺']
    );
    expect(prompt).toContain('長谷寺');
    expect(prompt).toContain('pathStyle');
    expect(prompt).toContain('foregroundFraming');
    expect(prompt).toContain('sceneProps');
  });

  it('parses fenced AI JSON, validates enums, and clamps prop coordinates', () => {
    const raw = `こちらが配置案です。
\`\`\`json
{
  "backdrop": "temple",
  "pathStyle": "curve",
  "foregroundFraming": "leaves",
  "shortTitle": "カーブ参道を進む",
  "sceneProps": [
    { "propId": "pine-tree", "x": -99, "y": -5, "z": 10, "rotationYDeg": 45, "scale": 9 },
    { "propId": "unknown-item", "x": 0, "y": 0, "z": -1 }
  ]
}
\`\`\``;

    const { config, error } = parsePhotoSceneJson(raw);
    expect(error).toBeUndefined();
    expect(config).not.toBeNull();
    expect(config?.backdrop).toBe('temple');
    expect(config?.pathStyle).toBe('curve');
    expect(config?.foregroundFraming).toBe('leaves');
    expect(config?.sceneProps.length).toBe(1);
    expect(config?.sceneProps[0].x).toBe(-6);
    expect(config?.sceneProps[0].y).toBe(0);
    expect(config?.sceneProps[0].z).toBe(3);
    expect(config?.sceneProps[0].scale).toBe(2.5);
  });

  it('rejects empty or invalid JSON gracefully', () => {
    expect(parsePhotoSceneJson('').config).toBeNull();
    expect(parsePhotoSceneJson('ただの文章').config).toBeNull();
    expect(parsePhotoSceneJson('{ invalid').config).toBeNull();
  });

  it('converts freeform Gemini photo JSON (e.g. forest chapel at dusk) into 3D scene props', () => {
    const freeform = JSON.stringify({
      scene_type: 'Architectural exterior, forest chapel',
      environment: {
        setting: 'Dense deciduous and evergreen forest at dusk',
        ground: 'Wet stone-paved pathway leading directly to the chapel entrance',
        props: [
          'Numerous small black-framed candle lanterns scattered along both sides of the path',
        ],
      },
      camera: {
        shot: 'Wide-angle establishing shot',
        angle: 'Eye-level',
        lens: '24mm-35mm equivalent',
      },
    });

    const { config, error } = parsePhotoSceneJson(freeform);
    expect(error).toBeUndefined();
    expect(config).not.toBeNull();
    expect(config?.backdrop).toBe('mountain');
    expect(config?.pathStyle).toBe('straight');
    expect(config?.timeOfDay).toBe('sunset');
    expect(config?.sceneProps.some((p) => p.propId === 'pine-tree')).toBe(true);
    expect(config?.sceneProps.some((p) => p.propId === 'street-lamp')).toBe(true);
  });

  it('builds curve, stairs, plaza pathways and gate/leaves foreground framing in Three.js', () => {
    const mat = new THREE.MeshStandardMaterial();
    const edgeMat = new THREE.LineBasicMaterial();

    const curveGroup = new THREE.Group();
    addStagePathway(curveGroup, 'curve', mat, edgeMat);
    expect(curveGroup.children.length).toBe(14);

    const stairsGroup = new THREE.Group();
    addStagePathway(stairsGroup, 'stairs', mat, edgeMat);
    expect(stairsGroup.children.length).toBeGreaterThanOrEqual(14);

    const plazaGroup = new THREE.Group();
    addStagePathway(plazaGroup, 'plaza', mat, edgeMat);
    expect(plazaGroup.children.length).toBe(1);

    const gateGroup = new THREE.Group();
    addForegroundFramingProps(gateGroup, 'gate', mat, mat, mat, edgeMat);
    expect(gateGroup.children.length).toBe(3);

    const leavesGroup = new THREE.Group();
    addForegroundFramingProps(leavesGroup, 'leaves', mat, mat, mat, edgeMat);
    expect(leavesGroup.children.length).toBe(6);
  });
});
