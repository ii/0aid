/**
 * AI Assist - Injects advice and automation during gameplay
 *
 * Priority order for idle villagers:
 * 1. Unfinished buildings (foundations)
 * 2. Food until high (>800)
 * 3. Balanced economy (Petra-like ratios)
 *
 * Hot-reloadable: Edit this file while playing and it reloads automatically!
 */

var g_AIAssist = {
	enabled: true,
	lastAdviceTime: 0,
	adviceCooldown: 3000,  // ms between advice messages
	lastAutoAssignTime: 0,
	autoAssignCooldown: 2000,  // ms between auto-assignments

	// Track what we've already warned about
	warnedAbout: {},

	// Configuration - EDIT THESE!
	config: {
		autoAssignIdleVillagers: true,   // Set true to auto-assign
		warnIdleVillagers: true,
		warnLowResources: true,
		warnUnderAttack: true,

		// Thresholds
		foodHighThreshold: 800,          // Food is "high" above this
		resourceWarningThreshold: 100,
		maxVillagersPerFoundation: 5,

		// Balanced economy ratios (should sum to 1.0)
		// Used when food is high
		balancedRatios: {
			"food": 0.35,
			"wood": 0.35,
			"stone": 0.15,
			"metal": 0.15
		}
	}
};

/**
 * Send a notification message (local only)
 */
function AIAssist_Notify(message)
{
	const now = Date.now();
	if (now - g_AIAssist.lastAdviceTime < g_AIAssist.adviceCooldown)
		return;

	g_AIAssist.lastAdviceTime = now;
	warn("[AI Assist] " + message);
}

/**
 * Get idle workers for current player
 */
function AIAssist_GetIdleWorkers()
{
	const playerID = Engine.GetPlayerID();
	if (playerID <= 0)
		return [];

	try {
		return Engine.GuiInterfaceCall("FindIdleUnits", {
			"idleClasses": [["Worker", "!Ship"]],
			"excludeUnits": []
		}) || [];
	} catch (e) {
		return [];
	}
}

/**
 * Get current resources for local player
 */
function AIAssist_GetResources()
{
	const simState = GetSimState();
	if (!simState || !simState.players)
		return null;

	const playerID = Engine.GetPlayerID();
	if (playerID <= 0 || playerID >= simState.players.length)
		return null;

	return simState.players[playerID].resourceCounts;
}

/**
 * Get all player entities and their states
 */
function AIAssist_GetPlayerEntities()
{
	const playerID = Engine.GetPlayerID();
	if (playerID <= 0)
		return [];

	try {
		const entities = Engine.GuiInterfaceCall("GetPlayerEntities");
		return entities || [];
	} catch (e) {
		return [];
	}
}

/**
 * Get entity state by ID
 */
function AIAssist_GetEntityState(entId)
{
	try {
		return Engine.GuiInterfaceCall("GetEntityState", entId);
	} catch (e) {
		return null;
	}
}

/**
 * Find unfinished buildings (foundations) that need builders
 */
function AIAssist_FindFoundations()
{
	const foundations = [];
	const entities = AIAssist_GetPlayerEntities();

	for (const entId of entities)
	{
		const state = AIAssist_GetEntityState(entId);
		if (state && state.foundation)
		{
			// Only include if not at max builders
			if (state.foundation.numBuilders < g_AIAssist.config.maxVillagersPerFoundation)
			{
				foundations.push({
					id: entId,
					position: state.position,
					numBuilders: state.foundation.numBuilders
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
function AIAssist_GetNeededResourceType()
{
	const resources = AIAssist_GetResources();
	if (!resources)
		return "food";

	const cfg = g_AIAssist.config;

	// If food is low, prioritize food
	if (resources.food < cfg.foodHighThreshold)
		return "food";

	// Otherwise, use balanced ratios - find what we're most lacking
	const ratios = cfg.balancedRatios;
	const total = resources.food + resources.wood + resources.stone + resources.metal;

	let mostNeeded = "wood";
	let maxDeficit = -Infinity;

	for (const [res, targetRatio] of Object.entries(ratios))
	{
		const currentRatio = resources[res] / (total || 1);
		const deficit = targetRatio - currentRatio;
		if (deficit > maxDeficit)
		{
			maxDeficit = deficit;
			mostNeeded = res;
		}
	}

	return mostNeeded;
}

/**
 * Find nearest resource of a specific type
 * Returns array of {id, position, type, amount}
 */
function AIAssist_FindResources(resourceType)
{
	const resources = [];

	// Get Gaia entities (player 0 has resources)
	try {
		// We need to get entities with resourceSupply
		// Use GetEntityState on visible entities
		const gaiaEnts = Engine.GuiInterfaceCall("GetPlayerEntities") || [];

		// Actually, Gaia resources aren't in GetPlayerEntities for our player
		// We'll need a different approach - check what's near our workers
		return resources;
	} catch (e) {
		return resources;
	}
}

/**
 * Calculate distance between two positions
 */
function AIAssist_Distance(pos1, pos2)
{
	if (!pos1 || !pos2)
		return Infinity;
	const dx = pos1.x - pos2.x;
	const dz = pos1.z - pos2.z;
	return Math.sqrt(dx * dx + dz * dz);
}

/**
 * Post a command to gather from nearest resource
 * Uses gather-near-position which finds resources automatically
 */
function AIAssist_GatherNearPosition(workerIds, resourceType, position)
{
	if (!workerIds.length || !position)
		return false;

	// resourceType needs both generic and specific
	// Use generic for both - engine will find nearest match
	Engine.PostNetworkCommand({
		"type": "gather-near-position",
		"entities": workerIds,
		"x": position.x,
		"z": position.z,
		"resourceType": { "generic": resourceType, "specific": resourceType },
		"queued": false
	});

	return true;
}

/**
 * Post a command to repair/build a foundation
 */
function AIAssist_RepairFoundation(workerIds, foundationId)
{
	if (!workerIds.length)
		return false;

	Engine.PostNetworkCommand({
		"type": "repair",
		"entities": workerIds,
		"target": foundationId,
		"autocontinue": true,
		"queued": false
	});

	return true;
}

/**
 * Auto-assign idle villagers based on priority
 */
function AIAssist_AutoAssignVillagers()
{
	const now = Date.now();
	if (now - g_AIAssist.lastAutoAssignTime < g_AIAssist.autoAssignCooldown)
		return;

	const idleWorkers = AIAssist_GetIdleWorkers();
	if (idleWorkers.length === 0)
		return;

	g_AIAssist.lastAutoAssignTime = now;

	// Get positions of idle workers
	const workersWithPos = [];
	for (const workerId of idleWorkers)
	{
		const state = AIAssist_GetEntityState(workerId);
		if (state && state.position)
		{
			workersWithPos.push({
				id: workerId,
				position: state.position
			});
		}
	}

	if (workersWithPos.length === 0)
		return;

	// Priority 1: Unfinished buildings
	const foundations = AIAssist_FindFoundations();
	if (foundations.length > 0)
	{
		// Assign workers to nearest foundations
		let assigned = 0;
		for (const foundation of foundations)
		{
			const needed = g_AIAssist.config.maxVillagersPerFoundation - foundation.numBuilders;
			if (needed <= 0)
				continue;

			// Find closest idle workers to this foundation
			workersWithPos.sort((a, b) =>
				AIAssist_Distance(a.position, foundation.position) -
				AIAssist_Distance(b.position, foundation.position)
			);

			const toAssign = workersWithPos.splice(0, Math.min(needed, workersWithPos.length));
			if (toAssign.length > 0)
			{
				AIAssist_RepairFoundation(toAssign.map(w => w.id), foundation.id);
				assigned += toAssign.length;
				AIAssist_Notify("Assigned " + toAssign.length + " villager(s) to construction");
			}

			if (workersWithPos.length === 0)
				break;
		}

		if (assigned > 0 && workersWithPos.length === 0)
			return;  // All workers assigned to construction
	}

	// Priority 2 & 3: Gather resources
	if (workersWithPos.length > 0)
	{
		const resourceType = AIAssist_GetNeededResourceType();

		// Find a central position among remaining idle workers
		let avgX = 0, avgZ = 0;
		for (const w of workersWithPos)
		{
			avgX += w.position.x;
			avgZ += w.position.z;
		}
		avgX /= workersWithPos.length;
		avgZ /= workersWithPos.length;

		// Use gather-near-position to let the engine find resources
		const workerIds = workersWithPos.map(w => w.id);
		AIAssist_GatherNearPosition(workerIds, resourceType, { x: avgX, z: avgZ });
		AIAssist_Notify("Assigned " + workerIds.length + " villager(s) to gather " + resourceType);
	}
}

/**
 * Main update function - called every simulation tick
 */
function AIAssist_OnSimulationUpdate()
{
	if (!g_AIAssist.enabled)
		return;

	const playerID = Engine.GetPlayerID();
	if (playerID <= 0)
		return;  // Observer or invalid

	// Warnings
	if (g_AIAssist.config.warnIdleVillagers)
	{
		const idleWorkers = AIAssist_GetIdleWorkers();
		if (idleWorkers.length > 5 && !g_AIAssist.warnedAbout.idle)
		{
			AIAssist_Notify(idleWorkers.length + " idle villagers!");
			g_AIAssist.warnedAbout.idle = true;
			setTimeout(() => { g_AIAssist.warnedAbout.idle = false; }, 30000);
		}
	}

	if (g_AIAssist.config.warnLowResources)
	{
		const resources = AIAssist_GetResources();
		if (resources && resources.food < g_AIAssist.config.resourceWarningThreshold)
		{
			if (!g_AIAssist.warnedAbout.food)
			{
				AIAssist_Notify("Low food: " + Math.floor(resources.food));
				g_AIAssist.warnedAbout.food = true;
				setTimeout(() => { g_AIAssist.warnedAbout.food = false; }, 60000);
			}
		}
	}

	// Auto-assign
	if (g_AIAssist.config.autoAssignIdleVillagers)
	{
		AIAssist_AutoAssignVillagers();
	}
}

/**
 * Toggle AI Assist on/off (call from console or bind to key)
 */
function AIAssist_Toggle()
{
	g_AIAssist.enabled = !g_AIAssist.enabled;
	warn("[AI Assist] " + (g_AIAssist.enabled ? "ENABLED" : "DISABLED"));
}

/**
 * Toggle auto-assignment specifically
 */
function AIAssist_ToggleAuto()
{
	g_AIAssist.config.autoAssignIdleVillagers = !g_AIAssist.config.autoAssignIdleVillagers;
	warn("[AI Assist] Auto-assign: " + (g_AIAssist.config.autoAssignIdleVillagers ? "ON" : "OFF"));
}

// Register with simulation update system
if (typeof registerSimulationUpdateHandler === "function")
{
	registerSimulationUpdateHandler(AIAssist_OnSimulationUpdate);
	warn("[AI Assist] Loaded! Auto-assign: " + (g_AIAssist.config.autoAssignIdleVillagers ? "ON" : "OFF"));
}
