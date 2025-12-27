/**
 * 0aid - AI Assist for 0 A.D.
 *
 * Priority order for idle villagers:
 * 1. Unfinished buildings (foundations)
 * 2. Food until high (>800)
 * 3. Balanced economy (Petra-like ratios)
 *
 * Hot-reloadable: Edit this file while playing and it reloads automatically!
 * Crash protection: Errors disable the mod instead of crashing the game.
 */

var g_0aid = {
  enabled: true,
  errorCount: 0,
  maxErrors: 3, // Disable after this many errors
  lastAdviceTime: 0,
  adviceCooldown: 3000, // ms between advice messages
  lastAutoAssignTime: 0,
  autoAssignCooldown: 2000, // ms between auto-assignments

  // Track what we've already warned about
  warnedAbout: {},

  // Configuration - EDIT THESE!
  config: {
    autoAssignIdleVillagers: true, // Set true to auto-assign
    warnIdleVillagers: true,
    warnLowResources: true,
    warnUnderAttack: true,

    // Thresholds
    foodHighThreshold: 800, // Food is "high" above this
    resourceWarningThreshold: 100,
    maxVillagersPerFoundation: 5,

    // Balanced economy ratios (should sum to 1.0)
    // Used when food is high
    balancedRatios: {
      food: 0.35,
      wood: 0.35,
      stone: 0.15,
      metal: 0.15,
    },
  },
};

// ============================================================================
// CRASH PROTECTION
// ============================================================================

/**
 * Safe wrapper for the main update loop
 * Catches errors and disables the mod instead of crashing the game
 */
function zeroaid_SafeUpdate() {
  if (!g_0aid.enabled) return;

  try {
    zeroaid_OnSimulationUpdate();
  } catch (e) {
    g_0aid.errorCount++;
    warn("[0aid] ERROR: " + e.message);
    if (e.stack) warn("[0aid] Stack: " + e.stack);

    if (g_0aid.errorCount >= g_0aid.maxErrors) {
      g_0aid.enabled = false;
      warn("[0aid] Too many errors (" + g_0aid.errorCount + "). Disabled.");
      warn(
        "[0aid] Fix the code, then call zeroaid_Enable() or use the zeroab button.",
      );
    }
  }
}

/**
 * Enable the mod (call after fixing errors)
 */
function zeroaid_Enable() {
  g_0aid.enabled = true;
  g_0aid.errorCount = 0;
  warn("[0aid] ENABLED (errors reset)");
}

/**
 * Disable the mod
 */
function zeroaid_Disable() {
  g_0aid.enabled = false;
  warn("[0aid] DISABLED");
}

/**
 * Toggle the mod on/off
 */
function zeroaid_Toggle() {
  if (g_0aid.enabled) zeroaid_Disable();
  else zeroaid_Enable();
}

/**
 * Toggle auto-assignment specifically
 */
function zeroaid_ToggleAuto() {
  g_0aid.config.autoAssignIdleVillagers =
    !g_0aid.config.autoAssignIdleVillagers;
  warn(
    "[0aid] Auto-assign: " +
      (g_0aid.config.autoAssignIdleVillagers ? "ON" : "OFF"),
  );
}

// ============================================================================
// NOTIFICATIONS
// ============================================================================

/**
 * Send a notification message (local only)
 */
function zeroaid_Notify(message) {
  const now = Date.now();
  if (now - g_0aid.lastAdviceTime < g_0aid.adviceCooldown) return;

  g_0aid.lastAdviceTime = now;
  warn("[0aid] " + message);
}

// ============================================================================
// GAME STATE QUERIES
// ============================================================================

/**
 * Get idle workers for current player
 */
function zeroaid_GetIdleWorkers() {
  const playerID = Engine.GetPlayerID();
  if (playerID <= 0) return [];

  return (
    Engine.GuiInterfaceCall("FindIdleUnits", {
      idleClasses: [["Worker", "!Ship"]],
      excludeUnits: [],
    }) || []
  );
}

/**
 * Get current resources for local player
 */
function zeroaid_GetResources() {
  const simState = GetSimState();
  if (!simState || !simState.players) return null;

  const playerID = Engine.GetPlayerID();
  if (playerID <= 0 || playerID >= simState.players.length) return null;

  return simState.players[playerID].resourceCounts;
}

/**
 * Get all player entities
 */
function zeroaid_GetPlayerEntities() {
  const playerID = Engine.GetPlayerID();
  if (playerID <= 0) return [];

  return Engine.GuiInterfaceCall("GetPlayerEntities") || [];
}

/**
 * Get entity state by ID
 */
function zeroaid_GetEntityState(entId) {
  return Engine.GuiInterfaceCall("GetEntityState", entId);
}

/**
 * Find unfinished buildings (foundations) that need builders
 */
function zeroaid_FindFoundations() {
  const foundations = [];
  const entities = zeroaid_GetPlayerEntities();

  for (const entId of entities) {
    const state = zeroaid_GetEntityState(entId);
    if (state && state.foundation) {
      // Only include if not at max builders
      if (
        state.foundation.numBuilders < g_0aid.config.maxVillagersPerFoundation
      ) {
        foundations.push({
          id: entId,
          position: state.position,
          numBuilders: state.foundation.numBuilders,
        });
      }
    }
  }

  // Sort by fewest builders first (prioritize lonely foundations)
  foundations.sort((a, b) => a.numBuilders - b.numBuilders);
  return foundations;
}

/**
 * Find the best resource type to gather based on current needs
 */
function zeroaid_GetNeededResourceType() {
  const resources = zeroaid_GetResources();
  if (!resources) return "food";

  const cfg = g_0aid.config;

  // If food is low, prioritize food
  if (resources.food < cfg.foodHighThreshold) return "food";

  // Otherwise, use balanced ratios - find what we're most lacking
  const ratios = cfg.balancedRatios;
  const total =
    resources.food + resources.wood + resources.stone + resources.metal;

  let mostNeeded = "wood";
  let maxDeficit = -Infinity;

  for (const [res, targetRatio] of Object.entries(ratios)) {
    const currentRatio = resources[res] / (total || 1);
    const deficit = targetRatio - currentRatio;
    if (deficit > maxDeficit) {
      maxDeficit = deficit;
      mostNeeded = res;
    }
  }

  return mostNeeded;
}

// ============================================================================
// DISTANCE HELPERS
// ============================================================================

/**
 * Calculate distance between two positions
 */
function zeroaid_Distance(pos1, pos2) {
  if (!pos1 || !pos2) return Infinity;
  const dx = pos1.x - pos2.x;
  const dz = pos1.z - pos2.z;
  return Math.sqrt(dx * dx + dz * dz);
}

// ============================================================================
// COMMANDS
// ============================================================================

/**
 * Post a command to gather from nearest resource
 */
function zeroaid_GatherNearPosition(workerIds, resourceType, position) {
  if (!workerIds.length || !position) return false;

  Engine.PostNetworkCommand({
    type: "gather-near-position",
    entities: workerIds,
    x: position.x,
    z: position.z,
    resourceType: { generic: resourceType, specific: resourceType },
    queued: false,
  });

  return true;
}

/**
 * Post a command to repair/build a foundation
 */
function zeroaid_RepairFoundation(workerIds, foundationId) {
  if (!workerIds.length) return false;

  Engine.PostNetworkCommand({
    type: "repair",
    entities: workerIds,
    target: foundationId,
    autocontinue: true,
    queued: false,
  });

  return true;
}

// ============================================================================
// AUTO-ASSIGN LOGIC
// ============================================================================

/**
 * Auto-assign idle villagers based on priority
 */
function zeroaid_AutoAssignVillagers() {
  const now = Date.now();
  if (now - g_0aid.lastAutoAssignTime < g_0aid.autoAssignCooldown) return;

  const idleWorkers = zeroaid_GetIdleWorkers();
  if (idleWorkers.length === 0) return;

  g_0aid.lastAutoAssignTime = now;

  // Get positions of idle workers
  const workersWithPos = [];
  for (const workerId of idleWorkers) {
    const state = zeroaid_GetEntityState(workerId);
    if (state && state.position) {
      workersWithPos.push({
        id: workerId,
        position: state.position,
      });
    }
  }

  if (workersWithPos.length === 0) return;

  // Priority 1: Unfinished buildings
  const foundations = zeroaid_FindFoundations();
  if (foundations.length > 0) {
    let assigned = 0;
    for (const foundation of foundations) {
      const needed =
        g_0aid.config.maxVillagersPerFoundation - foundation.numBuilders;
      if (needed <= 0) continue;

      // Find closest idle workers to this foundation
      workersWithPos.sort(
        (a, b) =>
          zeroaid_Distance(a.position, foundation.position) -
          zeroaid_Distance(b.position, foundation.position),
      );

      const toAssign = workersWithPos.splice(
        0,
        Math.min(needed, workersWithPos.length),
      );
      if (toAssign.length > 0) {
        zeroaid_RepairFoundation(
          toAssign.map((w) => w.id),
          foundation.id,
        );
        assigned += toAssign.length;
        zeroaid_Notify(
          "Assigned " + toAssign.length + " villager(s) to construction",
        );
      }

      if (workersWithPos.length === 0) break;
    }

    if (assigned > 0 && workersWithPos.length === 0) return; // All workers assigned to construction
  }

  // Priority 2 & 3: Gather resources
  if (workersWithPos.length > 0) {
    const resourceType = zeroaid_GetNeededResourceType();

    // Find a central position among remaining idle workers
    let avgX = 0,
      avgZ = 0;
    for (const w of workersWithPos) {
      avgX += w.position.x;
      avgZ += w.position.z;
    }
    avgX /= workersWithPos.length;
    avgZ /= workersWithPos.length;

    const workerIds = workersWithPos.map((w) => w.id);
    zeroaid_GatherNearPosition(workerIds, resourceType, { x: avgX, z: avgZ });
    zeroaid_Notify(
      "Assigned " + workerIds.length + " villager(s) to gather " + resourceType,
    );
  }
}

// ============================================================================
// MAIN UPDATE LOOP
// ============================================================================

/**
 * Main update function - called every simulation tick (wrapped by SafeUpdate)
 */
function zeroaid_OnSimulationUpdate() {
  const playerID = Engine.GetPlayerID();
  if (playerID <= 0) return; // Observer or invalid

  // Warnings
  if (g_0aid.config.warnIdleVillagers) {
    const idleWorkers = zeroaid_GetIdleWorkers();
    if (idleWorkers.length > 5 && !g_0aid.warnedAbout.idle) {
      zeroaid_Notify(idleWorkers.length + " idle villagers!");
      g_0aid.warnedAbout.idle = true;
      setTimeout(() => {
        g_0aid.warnedAbout.idle = false;
      }, 30000);
    }
  }

  if (g_0aid.config.warnLowResources) {
    const resources = zeroaid_GetResources();
    if (resources && resources.food < g_0aid.config.resourceWarningThreshold) {
      if (!g_0aid.warnedAbout.food) {
        zeroaid_Notify("Low food: " + Math.floor(resources.food));
        g_0aid.warnedAbout.food = true;
        setTimeout(() => {
          g_0aid.warnedAbout.food = false;
        }, 60000);
      }
    }
  }

  // Auto-assign
  if (g_0aid.config.autoAssignIdleVillagers) {
    zeroaid_AutoAssignVillagers();
  }
}

// ============================================================================
// INITIALIZATION
// ============================================================================

// Register with simulation update system using the SAFE wrapper
if (typeof registerSimulationUpdateHandler === "function") {
  registerSimulationUpdateHandler(zeroaid_SafeUpdate);
  warn(
    "[0aid] Loaded! Auto-assign: " +
      (g_0aid.config.autoAssignIdleVillagers ? "ON" : "OFF"),
  );
  warn(
    "[0aid] Crash protection: enabled (max " + g_0aid.maxErrors + " errors)",
  );
}
