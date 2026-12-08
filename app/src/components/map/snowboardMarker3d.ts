import { createSnowRenderer, createSnowScene } from './snow-markers3d';

export const createRunnerRenderer = (canvas: HTMLCanvasElement) => createSnowRenderer(canvas, 'snowboard');
export const createModelScene = () => createSnowScene('snowboard');
