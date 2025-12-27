/**
 * zeroab - Zero AI Button
 *
 * Simple toggle button for 0aid mod.
 * This is intentionally separate from 0aid so that if 0aid crashes,
 * this button still works and you can re-enable 0aid after fixing it.
 */

var g_zeroab = {
    button: null,
    initialized: false
};

/**
 * Initialize the button
 */
function zeroab_Init()
{
    if (g_zeroab.initialized)
        return;

    g_zeroab.button = Engine.GetGUIObjectByName("zeroab_panel");
    if (g_zeroab.button)
    {
        g_zeroab.initialized = true;
        zeroab_UpdateCaption();
        warn("[zeroab] Loaded!");
    }
}

/**
 * Update button text to show current 0aid state
 */
function zeroab_UpdateCaption()
{
    if (!g_zeroab.button)
        return;

    // Check if 0aid exists and its state
    let enabled = false;
    let hasError = false;
    let loaded = false;

    try {
        if (typeof g_0aid !== "undefined")
        {
            loaded = true;
            enabled = g_0aid.enabled;
            hasError = g_0aid.errorCount > 0;
        }
    } catch (e) {
        // 0aid not loaded
    }

    if (!loaded)
        g_zeroab.button.caption = "0aid: N/A";
    else if (hasError)
        g_zeroab.button.caption = "0aid: ERR";
    else if (enabled)
        g_zeroab.button.caption = "0aid: ON";
    else
        g_zeroab.button.caption = "0aid: OFF";
}

/**
 * Toggle 0aid on/off
 */
function zeroab_Toggle()
{
    try {
        if (typeof g_0aid === "undefined")
        {
            warn("[zeroab] 0aid mod not loaded!");
            return;
        }

        if (typeof zeroaid_Toggle === "function")
        {
            zeroaid_Toggle();
        }
        else
        {
            // Fallback: directly toggle the flag
            g_0aid.enabled = !g_0aid.enabled;
            g_0aid.errorCount = 0;  // Reset error count on manual toggle
            warn("[0aid] " + (g_0aid.enabled ? "ENABLED" : "DISABLED"));
        }

        zeroab_UpdateCaption();
    } catch (e) {
        warn("[zeroab] Error toggling 0aid: " + e.message);
    }
}

/**
 * Periodic update to keep button state in sync
 */
function zeroab_OnTick()
{
    if (!g_zeroab.initialized)
        zeroab_Init();

    // Update caption periodically to reflect 0aid state
    zeroab_UpdateCaption();
}

// Register tick handler
if (typeof registerSimulationUpdateHandler === "function")
{
    registerSimulationUpdateHandler(zeroab_OnTick);
}
