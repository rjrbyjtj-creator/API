/**
 * Coordinate scaling helper. Adapted from OpenComputer's shared/coordinates.ts.
 * Copyright (c) 2026 Andrew Krikorian and OpenComputer contributors.
 * Licensed under the MIT License; see third-party/OPENCOMPUTER-MIT.txt.
 */
export function scaleCoordinate(value: number, sourceSize: number, targetSize: number): number {
  if (sourceSize < 2 || targetSize < 2) throw new Error("Coordinate spaces must be at least 2 pixels.");
  return Math.round((value / (sourceSize - 1)) * (targetSize - 1));
}
