// robots.txt is how a site tells crawlers where they may not go.
// A file is made of groups: one or more "User-agent" lines, then the rules
// for those bots. We obey the group naming us, or else the "*" group.

// Returns { rules, crawlDelay } for the given bot name.
export function parseRobots(txt, bot) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;

  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === "user-agent") {
      if (!lastWasAgent) groups.push((current = { agents: [], rules: [], crawlDelay: 0 }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if ((key === "allow" || key === "disallow") && value) {
      current.rules.push({ allow: key === "allow", length: value.length, pattern: toRegex(value) });
    } else if (key === "crawl-delay" && Number(value) > 0) {
      current.crawlDelay = Number(value); // seconds the site wants between our requests
    }
  }

  const named = groups.filter((g) => g.agents.includes(bot.toLowerCase()));
  const chosen = named.length ? named : groups.filter((g) => g.agents.includes("*"));
  return {
    rules: chosen.flatMap((g) => g.rules),
    crawlDelay: Math.max(0, ...chosen.map((g) => g.crawlDelay)),
  };
}

// Rules match from the start of the path. "*" means "anything", a final "$" means "ends here".
function toRegex(rule) {
  const anchored = rule.endsWith("$");
  const body = (anchored ? rule.slice(0, -1) : rule)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp("^" + body + (anchored ? "$" : ""));
}

// The most specific (longest) matching rule decides; on a tie, Allow wins.
// No matching rule means the path is allowed.
export function isAllowed(robots, path) {
  let best = null;
  for (const rule of robots.rules) {
    if (!rule.pattern.test(path)) continue;
    if (!best || rule.length > best.length || (rule.length === best.length && rule.allow)) best = rule;
  }
  return best ? best.allow : true;
}

export const ALLOW_ALL = { rules: [], crawlDelay: 0 };
