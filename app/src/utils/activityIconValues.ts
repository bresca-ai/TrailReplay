// Plain values with no imports, so code that runs in the route-parsing worker
// (gpx/trackStats.ts) can use them. activityIcons.ts pulls in React, three.js
// and every 3D marker; importing it from the worker crashed the worker on load
// and silently moved parsing of big files onto the main thread.
export const SVG_ACTIVITY_ICON_VALUES = {
  walking: 'svg-walking',
  running: 'svg-running',
  biking: 'svg-biking',
  swimming: 'svg-swimming',
} as const;

export const DEFAULT_ACTIVITY_ICON = SVG_ACTIVITY_ICON_VALUES.walking;
