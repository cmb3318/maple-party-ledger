/**
 * Turn the already-filtered assignments into the active board hierarchy.
 * Give each leaf exactly one payout, so neither grouping nor zoom can double count.
 */
export function raidTreemap(raids, mode, {
  partyName,
  raidKey,
  createPortrait,
  createBossIcon,
  partyColor,
  actionMode = "check",
  decorateDrop,
  separateMonthly = false,
}) {
  if (!separateMonthly) {
    return buildTree(raids, []);
  }
  const periods = { weekly: [], monthly: [] };
  for (const raid of raids) {
    periods[raid.boss.cycle === "monthly" ? "monthly" : "weekly"].push(raid);
  }
  return Object.entries(periods).flatMap(([cycle, assignments]) => {
    if (!assignments.length) return [];
    const path = [["cycle", cycle]];
    const children = buildTree(assignments, path);
    return [{
      id: JSON.stringify(path),
      kind: "cycle",
      cycle,
      name: cycle === "monthly" ? "월간" : "주간",
      amount: children.reduce((total, node) => total + node.amount, 0),
      children,
    }];
  });

  function buildTree(assignments, rootPath) {
    const character = ({ character: item }) => ({
      key: item.name,
      kind: "character",
      name: item.name,
      createImage: () => createPortrait(item),
      detail: [item.profile?.world, item.profile?.job, item.profile?.level && "Lv. " + item.profile.level]
        .filter(Boolean)
        .join(" · "),
    });
    const party = (raid) => ({
      key: raid.squad ? ["squad", raid.squad.id] : [raid.size === 1 ? "solo" : "unassigned"],
      kind: "party",
      name: partyName(raid),
      color: raid.squad ? partyColor(raid.squad) : undefined,
      detail: raid.squad?.note,
      solo: !raid.squad && raid.size === 1,
    });
    const boss = ({ boss: item }) => ({
      key: item.id,
      kind: "boss",
      name: item.name,
      createImage: () => createBossIcon(item),
      detail: item.cycle === "monthly" ? "월간" : "주간",
    });
    const plans = {
      characters: [character, party, boss],
      squads: [party, character, boss],
      bosses: [boss, character],
    };
    const headings = plans[mode] ?? plans.characters;
    const tree = new Map();

    for (const raid of assignments) {
      let groups = tree;
      const path = [...rootPath];
      const amount = Number.isFinite(raid.value) ? Math.max(0, raid.value) : 0;
      for (let i = 0; i < headings.length; i++) {
        const { key, ...identity } = headings[i](raid);
        path.push([identity.kind, key]);
        const id = JSON.stringify(path);
        const isLeaf = i === headings.length - 1;
        let node = groups.get(id);
        if (!node) {
          node = { ...identity, id, amount: 0, children: new Map() };
          // Match the same raid across a split or merge. Keep the duplicate monthly groups distinct.
          if (isLeaf) {
            const cycle = raid.boss.cycle === "monthly" ? "월간" : "주간";
            const key = raidKey(raid);
            Object.assign(node, {
              raid,
              raidKey: key,
              periodMotionKey: JSON.stringify(["raid", key]),
              cleared: Boolean(raid.done),
              color: raid.squad ? partyColor(raid.squad) : undefined,
              actionMode,
              decorateDrop: actionMode === "drops" ? decorateDrop : undefined,
              actionLabel: actionMode === "drops" ? (raid.done ? "물욕템 기재" : "미격파")
                : actionMode === "edit" ? "보스 설정" : raid.done ? "격파 취소" : "격파 완료",
              badge: raid.level,
              detail: [
                raid.character.name, raid.boss.name, raid.level, cycle,
                partyName(raid), raid.size + "인",
                raid.note,
              ].filter(Boolean).join(" · "),
            });
          } else {
            node.periodMotionKey = rootPath[0]?.[1] === "monthly" ? id : JSON.stringify(path.slice(rootPath.length));
          }
          groups.set(id, node);
        }
        node.amount += amount;
        groups = node.children;
      }
    }
    const materialize = (groups) => [...groups.values()].map(({ children, ...node }) => (
      children.size ? { ...node, children: materialize(children) } : node
    ));
    return materialize(tree);
  }
}
