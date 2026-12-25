<script>
  // Whose journal this is. The name is friendlier; the address is what actually
  // decides whose photos these are, so both are one press away.
  import Icon from "../src/components/Icon.svelte";
  let { me, home = false, onSignOut } = $props();
  let open = $state(false);
  let root;
  const name = $derived(me.name || me.email);
</script>

<svelte:window
  onpointerdown={(e) => { if (open && !root?.contains(e.target)) open = false; }}
  onkeydown={(e) => { if (open && e.key === "Escape") { e.stopImmediatePropagation(); open = false; root?.querySelector("button")?.focus(); } }} />

<div class="acct" bind:this={root}>
  <button class="who" aria-expanded={open} aria-label={`Account: ${name}`} title={me.email} onclick={() => (open = !open)}>
    {#if me.picture}<img src={me.picture} alt="" width="34" height="34" referrerpolicy="no-referrer" />{:else}<span aria-hidden="true">{name.trim()[0]?.toUpperCase()}</span>{/if}
  </button>
  {#if open}
    <div class="menu">
      <p><strong>{name}</strong>{#if me.name}<span>{me.email}</span>{/if}</p>
      <!-- Only when there is something at "/": without a home gallery it would
           lead straight back here. -->
      {#if home}<a href="/" target="_blank" rel="noopener">Your home page<Icon name="out" size={15} /></a>{/if}
      {#if me.google}<button onclick={onSignOut}>Sign out</button>{/if}
    </div>
  {/if}
</div>

<style>
  .acct { position: relative; flex: none; }
  .who { display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; background: none; }
  .who img, .who span { width: 34px; height: 34px; border-radius: 50%; box-shadow: 0 0 0 1px var(--edge); background: var(--paper-2); object-fit: cover; }
  .who span { display: grid; place-items: center; font-weight: 800; font-size: 17px; }
  .menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 30; min-width: 220px; max-width: calc(100vw - 28px); padding: 6px 0; border: 1px solid var(--edge); border-radius: 3px; background: var(--paper); box-shadow: var(--lift); animation: drop 140ms var(--ease); }
  .menu p { display: grid; margin: 0; padding: 8px 16px 10px; overflow-wrap: anywhere; }
  .menu p:not(:last-child) { border-bottom: 1px solid var(--rule); }
  .menu strong { font-size: 18px; font-weight: 800; }
  .menu p span { color: var(--ink-2); font-size: 15px; }
  .menu a, .menu button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 44px; padding: 0 16px; border: 0; background: none; font-size: 17px; font-weight: 700; text-align: left; text-decoration: none; }
  .menu a:hover, .menu button:hover { background: var(--paper-2); }
  @keyframes drop { from { opacity: 0; transform: translateY(-4px); } }
</style>
