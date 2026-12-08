import { createSnowRenderer, createSnowScene } from './snow-markers3d';

export const createRunnerRenderer = (canvas: HTMLCanvasElement) => createSnowRenderer(canvas, 'split-up');
export const createModelScene = () => createSnowScene('split-up');
