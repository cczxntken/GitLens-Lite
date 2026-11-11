export interface CommitGraphRow {
  /** 当前提交所在车道。 */
  lane: number;
  /** 进入该行时仍活跃的车道。 */
  activeBefore: boolean[];
  /** 离开该行后仍活跃的车道。 */
  activeAfter: boolean[];
  /** 从上方汇入当前提交的其他车道。 */
  converges: number[];
  /** 从当前提交分叉到下方父提交的车道。 */
  branches: number[];
}

export interface CommitGraph {
  laneCount: number;
  rows: CommitGraphRow[];
}

export interface CommitGraphInput {
  sha: string;
  parents: readonly string[];
}

interface Lane {
  sha: string | null;
}

function firstFreeLane(lanes: Lane[], start: number): number {
  for (let index = start; index < lanes.length; index += 1) {
    if (lanes[index]!.sha == null) return index;
  }
  for (let index = 0; index < lanes.length; index += 1) {
    if (lanes[index]!.sha == null) return index;
  }
  lanes.push({ sha: null });
  return lanes.length - 1;
}

/**
 * 按 git log 顺序计算单分支提交列表的车道：首父提交延续当前车道，
 * 其余父提交分配到右侧空车道；多条车道等待同一提交时标记为汇入。
 */
export function buildCommitGraph(commits: readonly CommitGraphInput[]): CommitGraph {
  const lanes: Lane[] = [];
  const rows: CommitGraphRow[] = [];
  let laneCount = 1;

  for (const commit of commits) {
    let lane = lanes.findIndex(item => item.sha === commit.sha);
    if (lane === -1) {
      lane = firstFreeLane(lanes, 0);
    }

    const activeBefore = lanes.map(item => item.sha != null);
    const converges: number[] = [];
    for (let index = 0; index < lanes.length; index += 1) {
      if (index !== lane && lanes[index]!.sha === commit.sha) {
        converges.push(index);
        lanes[index]!.sha = null;
      }
    }

    const [firstParent, ...otherParents] = commit.parents;
    lanes[lane]!.sha = firstParent ?? null;

    const branches: number[] = [];
    for (const parent of otherParents) {
      let target = lanes.findIndex(item => item.sha === parent);
      if (target === -1) {
        target = firstFreeLane(lanes, lane + 1);
        lanes[target]!.sha = parent;
      }
      branches.push(target);
    }

    while (lanes.length > 0 && lanes[lanes.length - 1]!.sha == null) {
      lanes.pop();
    }

    const activeAfter = lanes.map(item => item.sha != null);
    laneCount = Math.max(laneCount, activeBefore.length, activeAfter.length, lane + 1);
    rows.push({ lane, activeBefore, activeAfter, converges, branches });
  }

  return { laneCount, rows };
}
