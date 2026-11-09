export interface GraphInputCommit {
  sha: string;
  parents: string[];
}

export interface GraphEdge {
  lane: number;
}

export interface GraphRow {
  sha: string;
  lane: number;
  passThrough: number[];
  edges: GraphEdge[];
  laneCount: number;
}

export interface GraphLayout {
  rows: GraphRow[];
  laneCount: number;
}

export function computeGraphLayout(commits: readonly GraphInputCommit[]): GraphLayout {
  const lanes: Array<string | null> = [];
  const rows: GraphRow[] = [];
  let laneCount = 0;

  for (const commit of commits) {
    let lane = lanes.indexOf(commit.sha);
    if (lane === -1) {
      lane = lanes.indexOf(null);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(commit.sha);
      } else {
        lanes[lane] = commit.sha;
      }
    }

    const lanesBefore = [...lanes];
    const nextLanes = [...lanes];
    const parents = commit.parents.filter(Boolean);
    const edges: GraphEdge[] = [];

    const firstParent = parents[0];
    if (firstParent != null) {
      const existing = nextLanes.indexOf(firstParent);
      if (existing !== -1) {
        nextLanes[lane] = null;
        edges.push({ lane: existing });
      } else {
        nextLanes[lane] = firstParent;
        edges.push({ lane });
      }
    } else {
      nextLanes[lane] = null;
    }

    for (const parent of parents.slice(1)) {
      let target = nextLanes.indexOf(parent);
      if (target === -1) {
        target = nextLanes.indexOf(null);
        if (target === -1) {
          target = nextLanes.length;
          nextLanes.push(parent);
        } else {
          nextLanes[target] = parent;
        }
      }
      edges.push({ lane: target });
    }

    const passThrough: number[] = [];
    for (let index = 0; index < lanesBefore.length; index++) {
      if (index === lane) continue;
      if (lanesBefore[index] == null) continue;
      if (nextLanes[index] === lanesBefore[index]) {
        passThrough.push(index);
      }
    }

    lanes.splice(0, lanes.length, ...nextLanes);

    let activeMax = -1;
    for (let index = 0; index < nextLanes.length; index++) {
      if (nextLanes[index] != null) activeMax = index;
    }
    const rowLaneCount = Math.max(activeMax + 1, lane + 1);
    laneCount = Math.max(laneCount, rowLaneCount);

    rows.push({
      sha: commit.sha,
      lane,
      passThrough,
      edges,
      laneCount: rowLaneCount,
    });
  }

  return { rows, laneCount };
}
