/**
 * The github tokens Create/Update Gist can use: a list kept in this
 * browser's localStorage, one of them selected, and the manager (the
 * #gistHelp dialog, menu → "manage tokens (n)") that adds, selects and
 * forgets them.  Mixed onto ShExBaseApp; see ShExBaseApp.js.
 *
 * Github can't hand a new token to this page, so its owner pastes it in.
 * Nor does it tell a page a token's name or when it expires (the header
 * that says when isn't one api.github.com exposes to other origins), so the
 * list has neither.  What github does say is whose a token is, and that is
 * asked once, as it is added.
 *
 * This is doc/ShExBaseApp-tokens.js's source (tsconfig.app.json compiles src/app/ into
 * doc/); edit here and run `npm run build`.
 */

/** One token, as GIST_TOKENS_KEY keeps it. */
interface GistToken {
  token: string;
  login?: string;   // whose github said it is, when it was added
  added?: string;   // when it was added here (ISO); none for the one GIST_TOKEN_KEY held
}
interface GistTokens {
  selected: string | null; // the token Create/Update Gist use
  tokens: GistToken[];
}

/** What this file adds to the app, declared here since the methods are
 * mixed in rather than written in the class body. */
interface ShExBaseApp {
  readGistTokens (): GistTokens;
  writeGistTokens (store: GistTokens): void;
  getGistToken (): string | null;
  gistTokenAdvice (): string;
  forgetGistToken (token: string): void;
  addGistToken (): Promise<any>;
  showGistTokens (said?: string, kind?: string, flash?: string): void;
  openGistTokens (said?: string): null;
  wireGistTokens (): void;
}

/** a token as the page shows it: never more than its last four characters */
function gistTokenTail (token: string): string {
  return "…" + token.slice(-4);
}

mixin(ShExBaseApp, {
  /** the list as localStorage has it, or an empty one where it has none or
   * something else; a token GIST_TOKEN_KEY still holds (from before the app
   * kept a list, or put there by hand) moves into the list, selected */
  readGistTokens () {
    let store: GistTokens = {selected: null, tokens: []};
    try {
      const parsed = JSON.parse(localStorage.getItem(GIST_TOKENS_KEY) || "null");
      if (parsed && Array.isArray(parsed.tokens))
        store = {
          selected: typeof parsed.selected === "string" ? parsed.selected : null,
          tokens: parsed.tokens.filter((t: any) => t && typeof t.token === "string" && t.token),
        };
    } catch (e) { /* not a list: start one */ }
    const legacy = (localStorage.getItem(GIST_TOKEN_KEY) || "").trim();
    if (legacy) {
      if (!store.tokens.some(t => t.token === legacy))
        store.tokens.push({token: legacy});
      store.selected = legacy;
      this.writeGistTokens(store);
    }
    if (!store.tokens.some(t => t.token === store.selected))
      store.selected = null;
    return store;
  },

  writeGistTokens (store: GistTokens) {
    localStorage.setItem(GIST_TOKENS_KEY, JSON.stringify(store));
    localStorage.removeItem(GIST_TOKEN_KEY);
  },

  /** the selected token, for Create/Update Gist; null when none is */
  getGistToken () {
    return this.readGistTokens().selected;
  },

  /** what to do about there being no selected token */
  gistTokenAdvice () {
    return this.readGistTokens().tokens.length
      ? "select one of these, or add another."
      : "add one below.";
  },

  forgetGistToken (token: string) {
    const store = this.readGistTokens();
    store.tokens = store.tokens.filter(t => t.token !== token);
    // not the next one down: it may be another account's, and which account
    // a gist goes to is its author's to say
    if (store.selected === token)
      store.selected = null;
    this.writeGistTokens(store);
    this.showGistTokens();
  },

  /** the manager's box → the list.  Github is asked whose token it is: the
   * answer names it in the list, and a 401 means it is no token at all. */
  async addGistToken () {
    const $input = $("#gistTokenInput");
    const token = String($input.val() || "").trim();
    const complain = (why: string) => {
      this.showGistTokens(why, "error");
      $input.trigger("focus");
      return null;
    };
    if (!token)
      return complain("Nothing to add: paste the token into the box first.");
    if (/\s/.test(token))
      return complain("That isn't a token: it has white space in it.");
    const store = this.readGistTokens();
    if (store.tokens.some(t => t.token === token)) {
      store.selected = token;
      this.writeGistTokens(store);
      $input.val("");
      this.showGistTokens("That token (" + gistTokenTail(token) + ") was here already; it is the selected one now.", "ok", token);
      return token;
    }

    const $add = $("#gistTokenAdd").prop("disabled", true);
    this.showGistTokens("Asking github whose token " + gistTokenTail(token) + " is…", "busy");
    let login: string | undefined, unchecked = "";
    try {
      const resp = await fetch("https://api.github.com/user", {
        headers: { "Accept": "application/vnd.github+json",
                   "Authorization": "token " + token },
      });
      if (resp.status === 401)
        return complain("Github doesn't know that token (it answered 401), so it wasn't added. "
                        + "Was all of it copied? Has it expired?");
      if (resp.ok)
        login = (await resp.json()).login;
      else
        unchecked = " Github wouldn't say whose it is (it answered " + resp.status + ").";
    } catch (e: any) {
      unchecked = " Github couldn't be asked whose it is (" + e.message + ").";
    } finally {
      $add.prop("disabled", false);
    }

    const latest = this.readGistTokens(); // another tab may have been at it meanwhile
    latest.tokens = latest.tokens.filter(t => t.token !== token)
      .concat([{token, login, added: new Date().toISOString()}]);
    latest.selected = token;
    this.writeGistTokens(latest);
    $input.val("");
    this.showGistTokens("Added " + (login ? login + "'s token" : "the token") + " (" + gistTokenTail(token)
                        + ") and selected it: Create Gist will use it." + unchecked,
                        "ok", token);
    return token;
  },

  /** draw what the list holds: the manager's rows, the count in the menu,
   * and whether Create/Update Gist have a token to use.  `said` is what just
   * happened, shown as `kind` ("ok", "error" or "busy"); `flash` is the
   * token whose row to draw the eye to. */
  showGistTokens (said?: string, kind?: string, flash?: string) {
    const store = this.readGistTokens();
    const $rows = $("#gistTokenList tbody").empty();
    store.tokens.forEach(t => {
      const $use = $("<input/>", {type: "radio", name: "gistTokenSelected", title: "use this token to create and update gists"})
            .prop("checked", t.token === store.selected)
            .on("change", () => {
              const now = this.readGistTokens();
              now.selected = t.token;
              this.writeGistTokens(now);
              this.showGistTokens("Create Gist will use " + (t.login ? t.login + "'s token" : "the token")
                                  + " (" + gistTokenTail(t.token) + ").", "ok", t.token);
            });
      const $forget = $("<button/>", {type: "button", class: "gistTokenForget"}).text("forget")
            .on("click", () => {
              this.forgetGistToken(t.token);
              this.showGistTokens("Forgot " + (t.login ? t.login + "'s token" : "the token") + " ("
                                  + gistTokenTail(t.token) + "). It still works wherever else it is kept, until it is deleted at github.", "ok");
            });
      $("<tr/>").toggleClass("selected", t.token === store.selected)
        .toggleClass("flash", t.token === flash)
        .append($("<td/>").append($use),
                $("<td/>").text(gistTokenTail(t.token)),
                $("<td/>").text(t.login || "?"),
                $("<td/>").text(t.added ? t.added.substring(0, 10) : "?"),
                $("<td/>").append($forget))
        .appendTo($rows);
    });
    $("#gistTokenList").toggle(store.tokens.length > 0);
    $("#gistTokenNone").toggle(store.tokens.length === 0);
    $("#gistTokenStatus").text(said || "").attr("class", said ? kind || "ok" : "");

    $("#gistTokenCount").text(store.tokens.length);
    const needs = store.selected === null;
    const $actions = $("#gistActions").toggleClass("needsToken", needs)
          .attr("aria-disabled", String(needs));
    if (needs)
      $actions.attr("title", "needs a github token: see \"manage tokens\"");
    else
      $actions.removeAttr("title");
  },

  /** the manager, over a closed menu; `said` is why it opened */
  openGistTokens (said?: string) {
    $("#gistHelp").dialog("open");
    this.showGistTokens(said, "error");
    if (said)
      $("#gistTokenInput").trigger("focus");
    return null;
  },

  wireGistTokens () {
    $("#gistHelp").dialog({
      autoOpen: false,
      modal: true,
      width: "50%",
      buttons: {
        "Dismiss": function (this: any) { $(this).dialog("close"); }
      },
    });
    $("#gistTokens").on("click", (evt: any) => {
      evt.preventDefault();
      this.toggleControls(); // close the menu; the dialog replaces it
      this.openGistTokens();
    });
    // github's form, with a token named for this site
    $(".gistTokenLink").attr("href", gistTokenUrl(location));
    $("#gistTokenAdd").on("click", () => { this.track(this.addGistToken()); });
    $("#gistTokenInput").on("keydown", (evt: any) => {
      if (evt.key !== "Enter")
        return true;
      this.track(this.addGistToken());
      return false;
    });
    // another tab of this site added or forgot one
    window.addEventListener("storage", (evt: StorageEvent) => {
      if (evt.key === GIST_TOKENS_KEY || evt.key === GIST_TOKEN_KEY || evt.key === null)
        this.showGistTokens();
    });
    this.showGistTokens();
  },
});
