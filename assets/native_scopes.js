/* The alternate evidence tiers are snapshots of the native FoldDisco callbacks. */
(() => {
  const tiers=["strict","review","explore"];
  window.nativeScopePage=(org,scope) => tiers.includes(scope) && scope!=="review" ?
    "data/"+org+"/scopes/"+scope+"/discovery.html" : "data/"+org+"/discovery.html";
  window.bindNativeScopes=(root,org) => {
    for(const tier of tiers) {
      const button=root.querySelector("#catalytic-scope-"+tier+"-btn");
      if(!button)continue;
      button.disabled=false;
      button.removeAttribute("aria-disabled");
      button.removeAttribute("title");
      button.onclick=()=>{ location.hash="#/"+org+"/discovery/"+tier; };
    }
  };
})();
