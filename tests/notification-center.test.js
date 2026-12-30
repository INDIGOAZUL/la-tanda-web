// Logic tests for js/components/notification-center.js, without a browser or a server.
// Run: node tests/notification-center.test.js   (Node 18 or newer, no packages needed)
"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const FILE = path.join(__dirname, "../js/components/notification-center.js");
const SOURCE = fs.readFileSync(process.env.NC_FILE || FILE, "utf8") + "\n;globalThis.NotificationCenter = NotificationCenter;";
const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ===== A small stand-in for the browser and the API =====

function createStorage() {
    const values = new Map();
    return {
        getItem: key => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: key => values.delete(key)
    };
}

// The real class with its real constructor. Only the parts that build DOM or play sounds are off.
function setup({ api, storage = createStorage(), pageSize = 50, timeout = 15000, panelOpen = true }) {
    const badges = [];
    const calls = [];
    const sent = [];
    const toasts = [];
    const document = {
        readyState: "loading",
        title: "Inicio",
        addEventListener() {},
        dispatchEvent() {},
        getElementById: id => (id === "notificationPanel" ? { classList: { contains: () => panelOpen, remove() {}, toggle() {} } } : null),
        querySelector: () => null,
        querySelectorAll: selector => (selector.includes("#notifBadge") ? badges : []),
        createElement: () => ({
            textContent: "",
            get innerHTML() {
                return this.textContent.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            }
        })
    };
    const window = {
        document, URL, URLSearchParams, AbortController, CustomEvent: class {}, atob,
        setTimeout, clearTimeout, setInterval, clearInterval,
        localStorage: storage,
        sessionStorage: createStorage(),
        location: { search: "", href: "" },
        fetch: async (url, options = {}) => {
            calls.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : null });
            return api(url, options);
        }
    };
    window.window = window;
    vm.createContext(window);
    vm.runInContext(SOURCE, window);
    storage.setItem("latanda_user_id", "u1");

    class TestCenter extends window.NotificationCenter {
        init() {}
        initFirebase() {}
        playNotificationSound() {}
        showToast(options) { toasts.push(options); }
    }
    const nc = new TestCenter();
    nc.pageSize = pageSize;
    nc.actionTimeoutMs = timeout;
    nc._channel = { postMessage: message => sent.push(message) };
    return { nc, window, document, storage, badges, calls, sent, toasts };
}

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
const apiError = (status, message, code) =>
    answer(status, { success: false, data: { error: { message, details: code ? { code } : {} } } });

// Keeps a list of notifications like the server does
const notificationsApi = list => (url, options = {}) => {
    const { pathname, searchParams } = new URL("http://test" + url);
    const read = pathname.match(/^\/api\/notifications\/read\/(.+)$/);
    if (pathname === "/api/notifications") {
        const offset = Number(searchParams.get("offset"));
        const page = list.slice(offset, offset + Number(searchParams.get("limit")));
        return answer(200, {
            success: true,
            data: { notifications: page.map(n => ({ ...n })), unread: list.filter(n => !n.read).length }
        });
    }
    if (read) {
        list.filter(n => n.id === read[1]).forEach(n => { n.read = true; });
        return answer(200, { success: true });
    }
    if (pathname === "/api/notifications/read-all") {
        list.forEach(n => { n.read = true; });
        return answer(200, { success: true });
    }
    if (options.method === "DELETE") {
        const index = list.findIndex(n => pathname.endsWith("/" + n.id));
        if (index >= 0) list.splice(index, 1);
        return answer(200, { success: true });
    }
    return answer(404, {});
};

// Notifications as the API sends them, with invented names
let lastId = 0;
const notification = (type, title, message, data = {}, hoursAgo = 0) => ({
    id: "n" + (++lastId), type, title, message, data, icon: "👤", read: false,
    created_at: new Date(NOW - hoursAgo * HOUR).toISOString()
});
const notice = (title, hoursAgo) => notification("system_notice", title, "m", {}, hoursAgo);
const follower = (name, id, hoursAgo) =>
    notification("new_follower", "Nuevo seguidor", name + " empezo a seguirte", { follower_id: "u" + id }, hoursAgo);
const followRequest = (name, id) =>
    notification("follow_request", "Solicitud para seguirte", name + " quiere seguirte. Aceptá solo si lo conocés.",
        { requester_id: id, url: "/conectar.html#solicitudes" });
const connectRequest = (name, id) =>
    notification("connect_request", name + " quiere conectar con vos", "Abrió tu enlace. Aceptá solo si lo conocés en persona; si no, rechazá o bloqueá.",
        { visitor_id: id, url: "/conectar.html#solicitudes" });
const invitation = (name, id, group, groupId, data) =>
    notification("group_invitation", "Nueva invitación a grupo", `${name} te ha invitado a unirte al grupo "${group}"`,
        { group_id: groupId, inviter_id: "u" + id, ...data });
const pinos = data => invitation("Ana", 1, "Pinos", "g", { invitation_token: "tok/1", ...data });

// In the shape NotificationCenter keeps them
const loaded = list => list.map(n => ({ ...n, originalType: n.type, time: n.created_at }));
const groupTitles = (nc, list) => nc.groupNotifications(loaded(list))
    .map(entry => (entry.members.length > 1 ? nc.getGroupTitle(entry) : entry.members[0].title));
const NAMES = ["Ana", "Luis", "María José", "Pedro Núñez", "Sofía"];

// ===== Grouping =====

function setupGrouping() {
    const { nc } = setup({ api: notificationsApi([]) });
    nc.loadedAll = true;
    return nc;
}

test("grouping: one notification stays as it is", () => {
    const nc = setupGrouping();
    const [entry] = nc.groupNotifications(loaded([follower("Ana", 1)]));
    assert.equal(entry.members.length, 1);
    assert.ok(!nc._itemHtml(entry.members[0]).includes("notification-group"));
});

test("grouping: five followers", () => {
    const list = NAMES.map((name, i) => follower(name, i, i));
    assert.deepEqual(groupTitles(setupGrouping(), list), ["Ana, Luis y 3 más empezaron a seguirte"]);
});

test("grouping: two people, the same person twice, different groups", () => {
    const nc = setupGrouping();
    const long = { ...invitation("Luis", 2, "Pinos", "g"), message: "Luis te invitó a «Pinos» (L. 4,200 cada quincena). Abrí la invitación…" };
    const reminder = { ...invitation("Ana", 1, "Pinos", "g"), title: "Recordatorio de invitación" };

    assert.deepEqual(groupTitles(nc, [invitation("Ana", 1, "Pinos", "g"), long]), ["Ana y Luis te invitaron a Pinos"]);
    assert.deepEqual(groupTitles(nc, [reminder, invitation("Ana", 1, "Pinos", "g")]), ["Ana te invitó a Pinos (2 notificaciones)"]);
    assert.equal(groupTitles(nc, [invitation("Ana", 1, "A", "a"), invitation("Luis", 2, "B", "b")]).length, 2);
    assert.deepEqual(groupTitles(nc, [followRequest("Ana", 1), followRequest("Luis", 2), followRequest("Pedro", 3)]), ["Ana, Luis y 1 más quieren seguirte"]);
    assert.deepEqual(groupTitles(nc, [connectRequest("Ana", 1), connectRequest("Luis", 2)]), ["Ana y Luis quieren conectar con vos"]);
    // Same name, two people
    assert.deepEqual(groupTitles(nc, [follower("Ana", 1), follower("Ana", 2)]), ["Ana y Ana empezaron a seguirte"]);
});

test("grouping: without a readable name, people are counted by id", () => {
    const nc = setupGrouping();
    const nameless = id => ({ ...follower("", id), message: "Otro texto" });

    for (const message of ["Alguien empezo a seguirte", "Otro texto", "empezo a seguirte", "", null, "x".repeat(70) + " empezo a seguirte"]) {
        const from = ids => ids.map(id => ({ ...follower("", id), message }));
        assert.deepEqual(groupTitles(nc, from([1, 2, 3])), ["Varias personas empezaron a seguirte"]);
        assert.deepEqual(groupTitles(nc, from([1, 1])), ["Alguien empezó a seguirte (2 notificaciones)"]);
    }
    assert.deepEqual(groupTitles(nc, [nameless(1), follower("Ana", 2), nameless(3)]), ["Ana y 2 más empezaron a seguirte"]);
    assert.deepEqual(groupTitles(nc, [nameless(1), follower("Ana", 1)]), ["Ana empezó a seguirte (2 notificaciones)"]);
    assert.deepEqual(groupTitles(nc, [connectRequest("Alguien", 1), connectRequest("Alguien", 2)]), ["Varias personas quieren conectar con vos"]);

    const unnamedInvite = id => ({ ...invitation("", id, "", "g"), message: "Otro texto" });
    assert.deepEqual(groupTitles(nc, [unnamedInvite(1), unnamedInvite(2)]), ["Varias personas te invitaron a un grupo"]);
    assert.deepEqual(groupTitles(nc, [unnamedInvite(1), invitation("Ana", 2, "Pinos {group} $&", "g")]), ["Ana y 1 más te invitaron a Pinos {group} $&"]);
});

test("grouping: social types by name, or by title", () => {
    const nc = setupGrouping();
    const social = (type, titles) => titles.map(title => notification(type, title, "m", { event_id: "e" }));
    assert.deepEqual(groupTitles(nc, social("social_comment", ["Ana comentó tu publicación", "Luis comentó tu publicación"])), ["Ana y Luis comentaron tu publicación"]);
    assert.deepEqual(groupTitles(nc, social("social_comment", ["Nuevo comentario", "Nuevo comentario"])), ["Nuevo comentario (2 notificaciones)"]);
    assert.equal(groupTitles(nc, social("social_like", ["", null])).length, 2);
});

test("grouping: missing target, missing person or bad date stays ungrouped", () => {
    const nc = setupGrouping();
    const twice = change => groupTitles(nc, [1, 2].map(() => ({ ...invitation("Ana", 1, "X", "g"), ...change }))).length;
    assert.equal(twice({}), 1);
    assert.equal(twice({ data: { inviter_id: 1 } }), 2);
    assert.equal(twice({ data: { group_id: "g" } }), 2);
    assert.equal(twice({ data: null }), 2);
    assert.equal(twice({ created_at: "nonsense" }), 2);
});

test("grouping: 23 hours together, 24 hours apart", () => {
    const nc = setupGrouping();
    const entries = nc.groupNotifications(loaded([0, 23, 24, 40].map((hours, i) => follower(NAMES[i], i, hours))));
    assert.deepEqual(entries.map(entry => entry.members.length), [2, 2]);
});

test("grouping: progress updates join across titles, payments only with the same title", () => {
    const nc = setupGrouping();
    const inGroup = (type, titles) => titles.map(title => notification(type, title, "m", { group_id: "g" }));
    assert.deepEqual(groupTitles(nc, inGroup("turn_updated", ["Turno 3 — Pinos", "Turno 4 — Pinos"])), ["Turno 3 (2 notificaciones)"]);
    assert.equal(groupTitles(nc, inGroup("payment_received", ["Pago de L. 100", "Pago de L. 200"])).length, 2);
    assert.equal(groupTitles(nc, inGroup("payment_received", ["Pago recibido", "Pago recibido"])).length, 1);
});

test("grouping: plural forms", () => {
    const nc = setupGrouping();
    const forms = {
        "te sigue": "te siguen",
        "ahora te sigue": "ahora te siguen",
        "quiere seguirte": "quieren seguirte",
        "empezó a seguirte": "empezaron a seguirte",
        "respondió a tu comentario": "respondieron a tu comentario",
        "te envió una solicitud": "te enviaron una solicitud",
        "le dio me gusta a tu publicación": "le dieron me gusta a tu publicación",
        "se unió a X": "se unieron a X",
        "pide unirse": "piden unirse"
    };
    Object.entries(forms).forEach(([one, several]) => assert.equal(nc._pluralizeAction(one), several));
});

test("grouping: 120 similar ones show 20 at a time, load the rest and are all marked read", async () => {
    const list = Array.from({ length: 120 }, (_, i) => follower("Persona" + i, i, i * 0.1));
    list.push(notice("Aviso", 60));
    const { nc, calls } = setup({ api: notificationsApi(list) });
    await nc.loadNotificationsFromAPI();

    const group = () => nc.groupNotifications(nc.notifications)[0];
    const shown = () => (nc._groupHtml(group()).match(/data-action="nc-delete"/g) || []).length;
    const first = group();
    assert.ok(first.open);
    assert.equal(nc.getGroupTitle(first), "Persona0, Persona1 y 48+ más empezaron a seguirte");

    nc.toggleGroup(first.id);
    assert.equal(shown(), 20);
    await nc.showMoreInGroup(first.id, first.members[0].id);
    assert.equal(shown(), 40);
    assert.equal(calls.length, 1); // still from the first page
    await nc.showMoreInGroup(first.id, first.members[0].id);
    assert.equal(shown(), 60);
    assert.ok(calls.some(call => call.url.includes("limit=20&offset=50")));

    await nc.markGroupAsRead(first.members[0].id);
    assert.equal(list.filter(n => !n.read).length, 1);
    assert.equal(nc.unreadCount, 1);
    assert.ok(!group().open);
    assert.equal(nc.getGroupTitle(group()), "Persona0, Persona1 y 118 más empezaron a seguirte");
});

// ===== Loading and stored data =====

test("stored data from before #268 still loads and keeps its shape", async () => {
    const old = [
        { id: 7, type: "social", icon: "👤", title: "Ana te sigue", message: "m", time: new Date(NOW).toISOString(), read: false, data: { follower_id: 1 }, originalType: "new_follower", urgent: false },
        { id: 8, type: "system", title: "Viejo", read: true }
    ];
    const storage = createStorage();
    storage.setItem("notifications_u1", JSON.stringify(old));
    const { nc } = setup({ storage, api: () => { throw new Error("offline"); } });

    assert.equal(await nc.loadNotificationsFromAPI(), false);
    assert.equal(nc.notifications.length, 2);
    assert.equal(nc.unreadCount, 1);
    nc.groupNotifications(nc.notifications).forEach(entry => nc._itemHtml(entry.members[0]));
    nc.saveToLocalStorage();
    assert.deepEqual(JSON.parse(storage.getItem("notifications_u1")), old);

    storage.setItem("notification_groups_u1", "[broken");
    assert.deepEqual({ ...nc.readStoredObject("notification_groups_u1") }, {});
});

test("paging: polling keeps loaded pages, new arrivals do not break the next page", async () => {
    const list = Array.from({ length: 65 }, (_, i) => notice("A" + i, i));
    const { nc } = setup({ api: notificationsApi(list), pageSize: 20 });
    await nc.loadNotificationsFromAPI();
    await nc.loadNotificationsFromAPI(true);
    assert.equal(nc.notifications.length, 40);

    for (let i = 0; i < 20; i++) list.unshift(notice("N" + i));
    await nc.loadNotificationsFromAPI(true);
    assert.equal(nc.notifications.length, 40);
    assert.equal(nc.loadedAll, false);
    await nc.loadNotificationsFromAPI(true);
    assert.equal(nc.notifications.length, 60);

    await nc.loadNotificationsFromAPI(); // 20 new ones fill the first page: no overlap, start over
    assert.equal(nc.notifications.length, 20);
    list.unshift(notice("Z"));
    await nc.loadNotificationsFromAPI(true);
    await nc.loadNotificationsFromAPI();
    while (!nc.loadedAll) await nc.loadNotificationsFromAPI(true);
    assert.equal(nc.notifications.length, 86);
    assert.equal(new Set(nc.notifications.map(n => n.id)).size, 86);
});

test("paging: two appends at once ask for one page", async () => {
    const list = Array.from({ length: 60 }, (_, i) => notice("A" + i, i));
    const { nc, calls } = setup({ api: notificationsApi(list), pageSize: 20 });
    await nc.loadNotificationsFromAPI();
    await Promise.all([nc.loadNotificationsFromAPI(true), nc.loadNotificationsFromAPI(true)]);
    assert.equal(calls.length, 2);
    assert.equal(nc.notifications.length, 40);
});

// ===== Accept and decline =====

const NO_MONEY = () => answer(200, { success: true, data: { required: false } });
const OK = () => answer(200, { success: true, data: {} });

// One loaded notification. `routes` answers everything outside /api/notifications: the entry
// notice (`notice`), the received invitations (`received`) and accept/decline (`decide`).
async function setupAction(item, routes = {}, options = {}) {
    const list = [].concat(item);
    const store = notificationsApi(list);
    const env = setup({
        ...options,
        api: (url, request) => {
            if (url.startsWith("/api/notifications")) return store(url, request);
            if (url.endsWith("/entry-notice")) return (routes.notice || NO_MONEY)(url, request);
            if (url.endsWith("/my-received")) return answer(200, { success: true, data: { invitations: routes.received || [] } });
            return (routes.decide || OK)(url, request);
        }
    });
    await env.nc.loadNotificationsFromAPI();
    env.calls.length = 0;
    env.sent.length = 0;
    env.html = (index = 0) => env.nc._itemHtml(env.nc.notifications[index]);
    env.tap = (action, index = 0) => {
        env.nc._askedAt.forEach((at, id) => env.nc._askedAt.set(id, at - 1000)); // as if the user had waited a second
        return env.nc.runInlineAction(list[index].id, action);
    };
    env.posts = () => env.calls.filter(call => call.method === "POST" && !call.url.startsWith("/api/notifications"));
    return env;
}

test("accept invitation: entry notice first, then a confirmation, then the accept call", async () => {
    const item = pinos();
    const env = await setupAction(item);

    const asking = env.tap("nc-accept");
    assert.ok(env.html().includes("fa-spinner") && env.html().includes("disabled"));
    await asking;
    assert.deepEqual(env.calls.map(call => call.method + " " + call.url), ["GET /api/invitations/token/tok%2F1/entry-notice"]);
    assert.ok(env.html().includes("No pide aportes de dinero. ¿Confirmás?"));
    assert.ok(env.html().includes("Confirmar") && env.html().includes("Cancelar"));
    assert.equal(env.nc.unreadCount, 1); // nothing decided yet

    const accepting = env.tap("nc-accept");
    assert.ok(env.html().includes("fa-spinner"));
    assert.equal(env.nc.unreadCount, 0);
    await accepting;
    assert.deepEqual(env.posts(), [{ url: "/api/invitations/token/tok%2F1/accept", method: "POST", body: {} }]);
    assert.ok(env.html().includes("Aceptada") && !env.html().includes("nc-accept"));
    assert.ok(env.storage.getItem("notification_actions_u1").includes("invitation:tok/1"));
    await wait(5);
    assert.equal(item.read, true);
});

test("accept invitation: cancel goes back, nothing is sent", async () => {
    const env = await setupAction(pinos());
    await env.tap("nc-accept");
    await env.tap("nc-cancel");
    assert.ok(env.html().includes("Aceptar") && !env.html().includes("Confirmás"));
    assert.deepEqual(env.posts(), []);
});

test("accept invitation: anything but required === false opens invitaciones.html", async () => {
    const notices = [
        { required: true, version: 2 }, { required: true, claim_stage: "decide" }, { required: false, claim_stage: "request" },
        { required: false, claim_stage: "waiting" }, { claim_stage: "request" }, {}, { required: null }, { required: "false" }
    ];
    for (const data of notices) {
        const env = await setupAction(pinos(), { notice: () => answer(200, { success: true, data }) });
        await env.tap("nc-accept");
        assert.equal(env.window.location.href, "invitaciones.html?token=tok%2F1", JSON.stringify(data));
        assert.deepEqual(env.posts(), []);
        assert.ok(env.html().includes("Revisar condiciones") && !env.html().includes("nc-accept"));
    }
});

test("entry notice arrives after the panel was closed: the page stays, the button changes", async () => {
    const env = await setupAction(pinos(), { notice: () => answer(200, { success: true, data: { required: true } }) }, { panelOpen: false });
    await env.tap("nc-accept");
    assert.equal(env.window.location.href, "");
    assert.ok(env.html().includes("Revisar condiciones") && !env.html().includes("nc-accept"));
    assert.deepEqual(env.posts(), []);
});

test("a confirmation that waited too long asks the server again", async () => {
    const notices = [{ required: false }, { required: false }];
    const env = await setupAction([pinos(), pinos({ invitation_token: "tok/2" })], { notice: () => answer(200, { success: true, data: notices.shift() || { required: false, claim_stage: "request" } }) });
    await env.tap("nc-accept", 0);
    env.nc._askedAt.forEach((at, id) => env.nc._askedAt.set(id, at - 61000));
    await env.tap("nc-accept", 1); // a newer question elsewhere does not refresh the old one
    await env.tap("nc-accept", 0);
    assert.deepEqual(env.posts(), []); // it has become a reserved spot
    assert.equal(env.window.location.href, "invitaciones.html?token=tok%2F1");

    const unchanged = await setupAction(pinos());
    await unchanged.tap("nc-accept");
    unchanged.nc._askedAt.forEach((at, id) => unchanged.nc._askedAt.set(id, at - 61000));
    await unchanged.tap("nc-accept");
    assert.deepEqual(unchanged.calls.map(call => call.url.split("/").pop()).slice(0, 3), ["entry-notice", "entry-notice", "accept"]);
    assert.ok(unchanged.html().includes("Aceptada"));
});

test("reserved spot: no Aceptar at all, and no accept call either", async () => {
    for (const data of [{ via: "placeholder_claim" }, { claim_stage: "decide" }, { via: "placeholder_claim", claim_stage: "request" }]) {
        const env = await setupAction(pinos(data));
        assert.ok(env.html().includes("Revisar condiciones") && !env.html().includes("nc-accept"));
        assert.ok(env.html().includes("Rechazar"));
        await env.tap("nc-accept"); // not reachable through a button
        assert.equal(env.window.location.href, "invitaciones.html?token=tok%2F1");
        assert.deepEqual(env.posts(), []);
    }
});

test("entry notice not available: nothing is accepted, the button comes back", async () => {
    const failures = [
        () => apiError(500, "x"), () => apiError(404, "Endpoint not found"), () => answer(200, { success: false }),
        () => { throw new Error("network"); }
    ];
    for (const notice of failures) {
        const env = await setupAction(pinos(), { notice });
        await env.tap("nc-accept");
        assert.deepEqual(env.posts(), []);
        assert.equal(env.window.location.href, "");
        assert.ok(env.html().includes("nc-accept") && !env.html().includes("disabled"));
        assert.deepEqual(env.toasts.map(toast => toast.type), ["error"]);
        assert.equal(env.nc.unreadCount, 1);
    }
});

test("answered before, on another page: done, not an error", async () => {
    const received = status => [{ token: "other", status: "accepted" }, { token: "tok/1", status }];
    const refuse = () => apiError(400, "x");

    for (const status of ["accepted", "declined"]) {
        const early = await setupAction(pinos(), { notice: refuse, received: received(status) });
        await early.tap("nc-accept");
        const late = await setupAction(pinos(), { decide: refuse, received: received(status) });
        await late.tap("nc-accept");
        await late.tap("nc-accept");
        for (const env of [early, late]) {
            assert.ok(env.html().includes("Ya resuelta"));
            assert.deepEqual(env.toasts, []);
            assert.equal(env.nc.unreadCount, 0);
        }
    }
    // Not logged in, not allowed or too many requests says nothing about the invitation
    for (const status of [401, 403, 429]) {
        const env = await setupAction(pinos(), { decide: () => apiError(status, "No"), received: received("accepted") });
        await env.tap("nc-accept");
        await env.tap("nc-accept");
        assert.equal(env.toasts[0].message, "No");
        assert.ok(!env.calls.some(call => call.url.endsWith("/my-received")));
    }
    // Still open or expired: a real error
    for (const status of ["pending", "expired"]) {
        const env = await setupAction(pinos(), { decide: () => apiError(400, "Grupo lleno"), received: received(status) });
        await env.tap("nc-accept");
        await env.tap("nc-accept");
        assert.equal(env.toasts[0].message, "Grupo lleno");
        assert.ok(env.html().includes("nc-accept"));
    }
});

test("a reminder shares the answer of its invitation, a new invitation does not", async () => {
    const reminder = { ...pinos(), title: "Recordatorio de invitación" };
    const env = await setupAction([reminder, pinos(), pinos({ invitation_token: "tok/2" })]);
    await env.tap("nc-accept", 1);
    await env.tap("nc-accept", 1);
    assert.deepEqual([0, 1, 2].map(i => env.html(i).includes("Aceptada")), [true, true, false]);
    env.tap("nc-accept", 0);
    assert.equal(env.posts().length, 1);

    const requests = await setupAction([followRequest("Ana", 1), followRequest("Ana", 1)]);
    await requests.tap("nc-decline", 1);
    assert.ok(requests.html(0).includes("nc-accept"));
});

test("accept: data.token as fallback, pending approval is not called accepted", async () => {
    const item = notification("group_invitation", "x", "m", { group_id: "g", token: "old" });
    const env = await setupAction(item, { decide: () => answer(200, { success: true, data: { pending_approval: true, message: "Espera a tu coordinador/a" } }) });
    await env.tap("nc-accept");
    await env.tap("nc-accept");
    assert.equal(env.posts()[0].url, "/api/invitations/token/old/accept");
    assert.ok(env.html().includes("Pendiente de aprobación"));
    assert.equal(env.toasts[0].message, "Espera a tu coordinador/a");
});

const FAILURES = {
    "HTTP 500": () => apiError(500, "Falló"),
    "200 with success: false": () => answer(200, { success: false, data: { error: { message: "Falló" } } }),
    "no connection": () => { throw new Error("network"); },
    "502 without JSON": () => ({ ok: false, status: 502, json: async () => { throw new Error("html"); } })
};
Object.entries(FAILURES).forEach(([name, decide]) => test("accept, rollback: " + name, async () => {
    const item = pinos();
    const env = await setupAction(item, { decide });
    await env.tap("nc-accept");
    const accepting = env.tap("nc-accept");
    assert.equal(env.nc.unreadCount, 0);
    await accepting;
    assert.equal(env.nc.unreadCount, 1);
    assert.equal(item.read, false);
    assert.ok(env.html().includes("nc-accept") && env.html().includes("unread") && !env.html().includes("disabled"));
    assert.deepEqual(env.toasts.map(toast => toast.type), ["error"]);
    assert.ok(env.toasts[0].message);
    assert.equal(env.storage.getItem("notification_actions_u1"), null);
    assert.deepEqual(env.sent.map(message => message.kind), ["read", "unread"]);
}));

test("accept: no answer within the time limit brings the buttons back", async () => {
    const never = (url, request) => new Promise((resolve, reject) => request.signal.addEventListener("abort", () => reject(new Error("abort"))));
    for (const routes of [{ notice: never }, { decide: never }]) {
        const env = await setupAction(pinos(), routes, { timeout: 30 });
        await env.tap("nc-accept");
        if (routes.decide) await env.tap("nc-accept");
        assert.ok(env.html().includes("nc-accept") && !env.html().includes("disabled"));
        assert.equal(env.toasts.length, 1);
    }
});

test("terms or age required by the accept call: consent is never sent", async () => {
    for (const [status, code] of [[400, "ENTRY_NOTICE_REQUIRED"], [409, "AGE_REQUIRED"]]) {
        const env = await setupAction(pinos(), { decide: () => apiError(status, "x", code) });
        await env.tap("nc-accept");
        await env.tap("nc-accept");
        assert.ok(!JSON.stringify(env.calls).includes("entry_notice_accepted"));
        assert.ok(env.html().includes("Revisar condiciones") && !env.html().includes("nc-accept"));
        assert.equal(env.nc.unreadCount, 1);
        env.tap("nc-view");
        assert.equal(env.window.location.href, "invitaciones.html?token=tok%2F1");
    }
});

test("follow_request and connect_request: one tap, no entry notice", async () => {
    let env = await setupAction(followRequest("Ana", 42));
    await env.tap("nc-accept");
    assert.deepEqual(env.calls[0], { url: "/api/connect/requests/decide", method: "POST", body: { kind: "follow", user_id: 42, action: "accept" } });

    env = await setupAction(connectRequest("Ana", 9));
    await env.tap("nc-decline");
    assert.deepEqual(env.calls[0].body, { kind: "connect", user_id: 9, action: "decline" });
    assert.ok(env.html().includes("Rechazada"));

    for (const body of [{ code: "REQUEST_NOT_FOUND" }, { data: { error: { details: { code: "REQUEST_NOT_FOUND" } } } }]) {
        env = await setupAction(followRequest("Ana", 42), { decide: () => answer(404, { success: false, ...body }) });
        await env.tap("nc-accept");
        assert.ok(env.html().includes("Ya resuelta"));
        assert.deepEqual(env.toasts, []);
    }
    env = await setupAction(followRequest("Ana", 42), { decide: () => answer(404, {}) }); // any other 404 is an error
    await env.tap("nc-accept");
    assert.ok(env.html().includes("nc-accept"));
});

test("decline invitation needs a second tap, and sends one request", async () => {
    const env = await setupAction(pinos(), { decide: async () => { await wait(10); return OK(); } });
    env.tap("nc-decline");
    assert.ok(env.html().includes("¿Rechazar? Confirmar"));
    assert.deepEqual(env.posts(), []);
    const declining = env.tap("nc-decline");
    env.tap("nc-decline");
    env.tap("nc-accept");
    await declining;
    env.tap("nc-accept");
    assert.deepEqual(env.posts().map(call => call.url), ["/api/invitations/token/tok%2F1/decline"]);
});

test("a double tap does not answer the question it brought up", async () => {
    for (const action of ["nc-accept", "nc-decline"]) {
        const env = await setupAction(pinos());
        const { id } = env.nc.notifications[0];
        await env.nc.runInlineAction(id, action);
        await env.nc.runInlineAction(id, action);
        assert.deepEqual(env.posts(), []);
        await wait(420);
        await env.nc.runInlineAction(id, action);
        assert.equal(env.posts().length, 1);
    }
});

test("another account in another tab: the page reloads, nothing is sent", async () => {
    const token = user => ["e30", Buffer.from(JSON.stringify({ user_id: user })).toString("base64url"), "x"].join(".");
    for (const action of ["nc-accept", "nc-decline"]) {
        const storage = createStorage();
        storage.setItem("auth_token", token("u1"));
        const env = await setupAction(pinos(), {}, { storage });
        let reloads = 0;
        env.window.location.reload = () => { reloads++; };
        storage.setItem("auth_token", token("u2"));
        await env.tap(action);
        assert.equal(reloads, 1);
        assert.deepEqual(env.calls, []);
    }
});

test("payment_due opens the payment modal and never pays; unsafe links get no button", async () => {
    const env = await setupAction(notification("payment_due", "Pago pendiente", "m", { group_id: "g 1" }));
    const { nc, window } = env;
    const labels = (type, data) => [...nc.getInlineActions({ id: "x", originalType: type, data }).map(action => action.label)];

    env.tap("nc-pay");
    assert.equal(window.location.href, "/groups-advanced-system.html?pay=g%201");
    let opened;
    window.openPaymentModal = groupId => { opened = groupId; };
    env.tap("nc-pay");
    assert.equal(opened, "g 1");
    assert.deepEqual(env.posts(), []);

    assert.deepEqual(labels("payment_due", { group_id: "g" }), ["Pagar"]);
    assert.deepEqual(labels("payment_due", {}), ["Ver"]);
    assert.deepEqual(labels("group_invitation", {}), ["Ver"]);
    assert.deepEqual(labels("marketplace_order_confirmation", { action_url: "/marketplace-social.html" }), ["Ver"]);
    assert.deepEqual(labels("marketplace_order_confirmation", { action_url: "https://evil.example" }), []);
    assert.deepEqual(labels("follow_request", { url: "javascript:alert(1)" }), []);
});

// ===== Read, delete and the unread count =====

// Like notificationsApi, but `matches` answers with an error or not at all
const failing = (list, matches, fail) => {
    const store = notificationsApi(list);
    return (url, options) => (matches(url, options) ? fail() : store(url, options));
};
const SAVE_FAILURES = [() => apiError(500, "x"), () => answer(200, { success: false }), () => { throw new Error("network"); }];

test("mark as read: goes back to unread when the server refuses", async () => {
    for (const fail of SAVE_FAILURES) {
        const list = [notice("A", 1), notice("B", 2)];
        const { nc, toasts, sent } = setup({ api: failing(list, url => url.includes("/read/"), fail) });
        await nc.loadNotificationsFromAPI();
        sent.length = 0;
        const saving = nc.markAsRead(list[0].id);
        assert.equal(nc.unreadCount, 1);
        await saving;
        assert.equal(nc.unreadCount, 2);
        assert.deepEqual(toasts.map(toast => toast.type), ["error"]);
        assert.deepEqual(sent.map(message => [message.kind, message.unread]), [["read", 1], ["unread", 2]]);
        await wait(2);
        await nc.loadNotificationsFromAPI(); // the next poll agrees
        assert.equal(nc.unreadCount, 2);
    }
});

test("mark as read: leaving the page is not a failure", async () => {
    const list = [notice("A", 1)];
    const { nc, toasts, sent } = setup({ api: failing(list, url => url.includes("/read/"), SAVE_FAILURES[2]) });
    await nc.loadNotificationsFromAPI();
    sent.length = 0;
    const saving = nc.markAsRead(list[0].id);
    nc._leftAt = Date.now(); // pagehide, then back with the back button
    await saving;
    assert.equal(nc.unreadCount, 0);
    assert.deepEqual(toasts, []);
    assert.deepEqual(sent.map(message => message.kind), ["read"]);
});

test("mark a group as read: only the ones that failed go back", async () => {
    const list = NAMES.map((name, i) => follower(name, i));
    const { nc, toasts } = setup({ api: failing(list, url => url.endsWith("/read/" + list[2].id), SAVE_FAILURES[0]) });
    await nc.loadNotificationsFromAPI();
    await nc.markGroupAsRead(list[0].id);
    assert.deepEqual(nc.notifications.filter(n => !n.read).map(n => n.id), [list[2].id]);
    assert.equal(nc.unreadCount, 1);
    assert.equal(toasts.length, 1);
});

test("mark all as read: goes back when the server refuses, other tabs never hear of it", async () => {
    for (const fail of SAVE_FAILURES) {
        const list = Array.from({ length: 30 }, (_, i) => notice("A" + i, i));
        list[1].read = true;
        let refuse = true;
        const { nc, toasts, sent, storage } = setup({ pageSize: 20, api: failing(list, url => refuse && url.endsWith("/read-all"), fail) });
        await nc.loadNotificationsFromAPI();
        assert.equal(nc.unreadCount, 29); // 19 loaded, 10 on the next page
        sent.length = 0;

        const saving = nc.markAllAsRead();
        assert.equal(nc.unreadCount, 0);
        await saving;
        assert.equal(nc.unreadCount, 29);
        assert.deepEqual(nc.notifications.filter(n => n.read).map(n => n.id), [list[1].id]);
        assert.equal(JSON.parse(storage.getItem("notifications_u1")).filter(n => !n.read).length, 19);
        assert.deepEqual(toasts.map(toast => toast.type), ["error"]);
        assert.deepEqual(sent, []);

        refuse = false; // a second try works
        await nc.markAllAsRead();
        assert.equal(nc.unreadCount, 0);
        assert.deepEqual(sent.map(message => message.kind), ["read-all"]);
        assert.ok(list.every(n => n.read));
    }
});

test("delete: comes back to its place when the server refuses, other tabs never hear of it", async () => {
    for (const fail of SAVE_FAILURES) {
        const list = [notice("A", 1), notice("B", 2), notice("C", 3)];
        const ids = list.map(n => n.id);
        const { nc, toasts, sent } = setup({ api: failing(list, (url, options) => options.method === "DELETE", fail) });
        await nc.loadNotificationsFromAPI();
        sent.length = 0;
        const deleting = [nc.deleteNotification(ids[1]), nc.deleteNotification(ids[2]), nc.deleteNotification(ids[0])];
        assert.equal(nc.notifications.length, 0);
        await Promise.all(deleting);
        assert.deepEqual(nc.notifications.map(n => n.id), ids);
        assert.equal(nc.unreadCount, 3);
        assert.equal(toasts.length, 3);
        assert.deepEqual(sent, []);
        await nc.loadNotificationsFromAPI();
        assert.equal(nc.notifications.length, 3);
    }
});

test("delete: saved, or already gone on the server", async () => {
    for (const status of [200, 404]) {
        const list = [notice("A", 1), notice("B", 2)];
        const [{ id }] = list;
        const { nc, toasts, sent } = setup({ api: failing(list, (url, options) => options.method === "DELETE", () => answer(status, {})) });
        await nc.loadNotificationsFromAPI();
        sent.length = 0;
        await nc.deleteNotification(id);
        assert.deepEqual(nc.notifications.map(n => n.title), ["B"]);
        assert.deepEqual(toasts, []);
        assert.deepEqual(sent.map(message => [message.kind, message.ids[0], message.unread]), [["delete", id, 1]]);
    }
});

test("unread count: every badge, the title and what is not loaded yet", async () => {
    const list = Array.from({ length: 70 }, (_, i) => notice("A" + i, i));
    const { nc, badges, document } = setup({ api: notificationsApi(list), pageSize: 20 });
    for (let i = 0; i < 3; i++) badges.push({ style: {}, classList: { add() {}, remove() {} } });

    await nc.loadNotificationsFromAPI();
    assert.deepEqual(badges.map(badge => badge.textContent), [70, 70, 70]);
    assert.equal(document.title, "(70) Inicio");
    nc.updateBadge();
    assert.equal(document.title, "(70) Inicio");
    await nc.markAsRead(list[0].id);
    assert.equal(document.title, "(69) Inicio");
    document.title = "Ana - La Tanda"; // the page changes its own title
    nc._updateTitle();
    assert.equal(document.title, "(69) Ana - La Tanda");
    await nc.loadNotificationsFromAPI(true);
    assert.equal(nc.unreadCount, 69);

    await nc.markAllAsRead();
    assert.equal(document.title, "Ana - La Tanda");
    list.unshift(notice("new"));
    await nc.loadNotificationsFromAPI();
    assert.equal(nc.unreadCount, 1);
    await nc.markAllAsRead(); // works a second time
    assert.equal(nc.unreadCount, 0);
});

test("a response from before the tap does not undo it", async () => {
    const list = [notice("A"), notice("B")];
    const store = notificationsApi(list);
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let slow = false;
    const { nc } = setup({
        api: async (url, options) => {
            const response = store(url, options);
            if (!slow || !url.includes("limit=")) return response;
            await gate;
            return response;
        }
    });
    await nc.loadNotificationsFromAPI();
    slow = true;
    const loading = nc.loadNotificationsFromAPI();
    await nc.markAsRead(nc.notifications[0].id);
    nc.deleteNotification(nc.notifications[1].id);
    release();
    await loading;
    assert.equal(nc.unreadCount, 0);
    assert.equal(nc.notifications.length, 1);
});

test("messages from other tabs: applied without an echo, other users ignored", async () => {
    const list = [0, 1, 2].map(i => notice("A" + i, i));
    const { nc, sent } = setup({ api: notificationsApi(list) });
    await nc.loadNotificationsFromAPI();
    sent.length = 0;
    const receive = (kind, ids, unread, userId = "u1") => {
        nc._onSyncMessage({ userId, kind, ids, unread });
        return nc.unreadCount;
    };

    nc._onSyncMessage(null);
    nc._onSyncMessage({ userId: "u1" });
    assert.equal(receive("read-all", [], 0, "other"), 3);
    assert.equal(receive("read", [list[0].id], 2), 2);
    assert.equal(receive("unread", [list[0].id], 3), 3);
    assert.equal(receive("delete", [list[1].id], 2), 2);
    assert.equal(nc.notifications.length, 2);
    assert.equal(receive("count", [], 9), 9);
    assert.equal(receive("read-all", [], 0), 0);
    assert.deepEqual(sent, []);
});

test("HTML in titles, names and ids is escaped", async () => {
    const html = "<img src=x onerror=alert(1)>";
    const list = [0, 1].map(i => invitation(html + i, i, html, '"><b>', { invitation_token: "t" }));
    list[0].id = '"><i>';
    const { nc } = setup({ api: notificationsApi(list) });
    await nc.loadNotificationsFromAPI();
    const [group] = nc.groupNotifications(nc.notifications);
    nc.toggleGroup(group.id);
    assert.ok(nc.getGroupTitle(group).startsWith(html)); // the name did reach the page
    assert.ok(!/<img|<b>|"><i>/.test(nc._groupHtml(group)));
});
