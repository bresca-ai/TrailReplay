import { createSnowRenderer, createSnowScene } from './snow-markers3d';

export const createRunnerRenderer = (canvas: HTMLCanvasElement) => createSnowRenderer(canvas, 'split-down');
export const createModelScene = () => createSnowScene('split-down');
