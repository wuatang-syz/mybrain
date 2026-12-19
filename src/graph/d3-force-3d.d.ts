declare module 'd3-force-3d' {
  // The library ships no declarations. Only expose the subset used by the offline packer.
  interface Simulation {
    stop(): Simulation;
    force(name: string, force: unknown): Simulation;
    tick(count: number): Simulation;
  }
  export function forceSimulation(nodes: object[], dimensions: 3): Simulation;
  export function forceCollide<N>(radius: (node: N) => number): unknown;
  export function forceLink<L>(links: L[]): {
    distance(distance: (link: L) => number): {strength(strength: (link: L) => number): unknown};
  };
}
