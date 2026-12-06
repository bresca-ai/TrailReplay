import { createSnowRenderer, createSnowScene } from './snow-markers3d';

export const createRunnerRenderer = (canvas: HTMLCanvasElement) => createSnowRenderer(canvas, 'ski-lift');
export const createModelScene = () => createSnowScene('ski-lift');
