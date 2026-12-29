if(typeof window.t!=="function"){window.t=function(k,o){return o&&o.defaultValue!=null?o.defaultValue:k;};}
// ===== NOTIFICATION CENTER v3.0 =====
// Updated: 2026-03-11
// Features: API sync, type-based colors, toast system, preferences modal
// Phase 2: Dual push (VAPID + FCM), smart push permission timing

class NotificationCenter {
    constructor() {
        this.notifications = [];
        this.unreadCount = 0;
        this.currentFilter = "all";
        this.userId = this.resolveUserId();
        this.storageKey = "notifications_" + this.userId;
        this.apiBase = window.API_BASE_URL || "";
        this.pollingInterval = null;
        this.pollingEnabled = true;
        this.pollIntervalMs = 120000; // v4.25.15: 60s → 120s (push covers urgent)
        this.preferences = null;
        this.fcmSupported = false;
        this.fcmMessaging = null;
        this.loadedAll = false;
        this.timeRefreshInterval = null;
        this._apiLoaded = false;

        // #268: full history in notificaciones.html, which loads 20 at a time
        this.historyPage = document.getElementById("ncPageList");
        this.pageSize = this.historyPage ? 20 : 50;
        this.online = null; // null until the first load has finished

        // #268: grouping
        this.groupWindowMs = 24 * 60 * 60 * 1000;
        this.groupPageSize = 20;
        this.groupMetaKey = "notification_groups_" + this.userId; // storageKey keeps its shape
        this.groupMeta = this.readStoredObject(this.groupMetaKey); // group id -> { shown, t }
        this._groupLoading = new Set();
        this._appendSkew = 0;
        this._appendPromise = null;

        // #268: inline actions
        this.actionTimeoutMs = 15000;
        this.actionsKey = "notification_actions_" + this.userId;
        this.actionResults = this.readStoredObject(this.actionsKey); // _resultKey() -> { result, t }
        this._actionState = new Map(); // notification id -> "loading:<action>" | "confirm" | "join" | "review"
        this._askedAt = new Map(); // notification id -> when its "are you sure" appeared
        this.noticeMaxAgeMs = 60000; // a confirmation that waited longer asks the server again
        this._listAccount = null; // whose notifications are loaded

        // #268: unread count, the same in every tab
        this.syncKey = "notification_sync_" + this.userId;
        this._channel = null;
        this._syncCount = 0;
        this._unreadOutside = 0; // unread on the server, but not in a loaded page
        this._recentWrites = new Map(); // notification id -> { read | deleted, doneAt }
        this._readAllDoneAt = 0;
        this._leftAt = 0; // when the page was last left
        this._titlePrefix = "";

        // #87: push permission banner timing
        this.pushActiveSecondsRequired = 30;
        this.pushIdleMs = 5000; // an interaction keeps the user "active" this long
        this.pushCooldownMs = 7 * 24 * 60 * 60 * 1000; // after every dismiss or deny
        this.pushMaxPrompts = 3;
        this._pushGate = null;

        this.initFirebase();
        this.init();
    }

    resolveUserId() {
        const directId = localStorage.getItem("latanda_user_id") || sessionStorage.getItem("userId");
        if (directId) return directId;
        
        try {
            const userData = localStorage.getItem("latanda_user_data") || localStorage.getItem("latanda_user");
            if (userData) {
                const parsed = JSON.parse(userData);
                if (parsed.id) return parsed.id;
                if (parsed.user_id) return parsed.user_id;
                if (parsed.userId) return parsed.userId;
            }
        } catch (e) {
        }
        
        return "demo-user";
    }

    init() {
        this.createPanel();
        this.createToastContainer();
        this.createPreferencesModal();

        // v4.25.7: Skip API calls if not authenticated
        if (this.userId === "demo-user") {
            this.loadFromLocalStorage();
            return;
        }
        this.attachEventListeners();
        this.initSync();
        this.loadNotificationsFromAPI();
        this.startPolling();
        this.initPushSubscription();

        // v4.16.12: Refresh time labels every 60s (M6)
        this.timeRefreshInterval = setInterval(() => {
            const panel = document.getElementById("notificationPanel");
            if (this.historyPage || (panel && panel.classList.contains("active"))) {
                document.querySelectorAll(".notification-item").forEach(item => {
                    const id = item.dataset.id;
                    const n = this.notifications.find(x => String(x.id) === String(id));
                    const timeEl = item.querySelector(".notification-time");
                    if (n && timeEl) timeEl.textContent = this.getTimeAgo(n.time);
                });
            }
        }, 60000);

        // v4.16.12: Auto-open panel if redirected from notificaciones.html
        if (new URLSearchParams(window.location.search).get('open') === 'notifications') {
            setTimeout(() => this.openPanel(), 1500);
            const url = new URL(window.location);
            url.searchParams.delete('open');
            window.history.replaceState({}, '', url);
        }
    }

    getAuthHeaders() {
        const token = localStorage.getItem("auth_token") || localStorage.getItem("authToken") || "";
        return token ? { "Authorization": "Bearer " + token } : {};
    }

    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = String(text != null ? text : '');
        return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    // Two appends at once would ask for the same offset, so they share one request
    loadNotificationsFromAPI(append, limit = this.pageSize) {
        if (!append) return this._fetchNotifications(false, limit);
        if (!this._appendPromise) {
            this._appendPromise = this._fetchNotifications(true, limit)
                .finally(() => { this._appendPromise = null; });
        }
        return this._appendPromise;
    }

    async _fetchNotifications(append, limit) {
        const startedAt = Date.now();
        const account = this._tokenAccount();
        try {
            const offset = append ? this.notifications.length + this._appendSkew : 0;
            const response = await fetch(this.apiBase + "/api/notifications?limit=" + limit + "&offset=" + offset, {
                method: "GET",
                headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" })
            });

            if (!response.ok) throw new Error("API error: " + response.status);

            const result = await response.json();

            if (result.success && result.data && result.data.notifications) {
                this._listAccount = account;
                let mapped = result.data.notifications.map(n => ({
                    id: n.id,
                    type: this.mapNotificationType(n.type),
                    icon: n.icon || this.getIconForType(n.type),
                    title: n.title,
                    message: n.message,
                    time: n.created_at,
                    read: n.read || false,
                    data: n.data || {},
                    originalType: n.type,
                    urgent: this.isUrgentType(n.type)
                }));

                const received = mapped.length; // before deleted ones are taken out
                const unread = this._applyRecentWrites(mapped, Number(result.data.unread) || 0, startedAt);
                mapped = mapped.filter(n => !n._deleted);

                if (append) {
                    // Deduplicate by id
                    const existingIds = new Set(this.notifications.map(n => n.id));
                    const newItems = mapped.filter(n => !existingIds.has(n.id));
                    this.notifications = this.notifications.concat(newItems);
                    // Items that arrived since the last load shift the pages. Without
                    // the skew, a page of duplicates would be requested forever.
                    this._appendSkew += received - newItems.length;
                    this.loadedAll = received < limit;
                } else {
                    // Keep the older pages that are already loaded, so polling does not
                    // cut a long list or an expanded group back to the first page
                    const older = this._apiLoaded && received >= limit ? this._olderThanPage(mapped) : [];
                    this.notifications = mapped.concat(older);
                    if (older.length === 0) this.loadedAll = received < limit;
                    this._appendSkew = 0;
                    this._apiLoaded = true;
                }

                const prevUnread = this.unreadCount;
                this._setUnreadTotal(unread);
                if (!append && this.unreadCount > prevUnread && prevUnread > 0) {
                    this.playNotificationSound();
                }
                if (this.unreadCount !== prevUnread) this._broadcast("count");
                this.saveToLocalStorage();
                this._updateSyncStatus(true);
                this.renderNotifications();
                return true;
            } else {
                throw new Error("Invalid API response");
            }
        } catch (error) {
            this._updateSyncStatus(false);
            // The stored copy has at most 100 entries: only use it when nothing is loaded
            if (this._apiLoaded) this.renderNotifications(); else this.loadFromLocalStorage();
            return false;
        }
    }

    // A response that was requested before a local change was saved still has the
    // old state. Opening the panel starts a request, so a quick tap on "read" hits this.
    // Corrects the items in place and returns the corrected unread total.
    _applyRecentWrites(items, unread, startedAt) {
        if (this._readAllDoneAt > startedAt) {
            items.forEach(n => { n.read = true; });
            unread = 0;
        }
        this._recentWrites.forEach((write, id) => {
            if (write.doneAt < startedAt) {
                this._recentWrites.delete(id);
                return;
            }
            const item = items.find(n => String(n.id) === id);
            if (!item) return;
            if (write.deleted) {
                if (!item.read) unread--;
                item._deleted = true;
            } else if (item.read !== write.read) {
                item.read = write.read;
                unread += write.read ? -1 : 1;
            }
        });
        return unread;
    }

    _setUnreadTotal(total) {
        const loaded = this.notifications.filter(n => !n.read).length;
        this._unreadOutside = Math.max(0, total - loaded);
        this.updateUnreadCount();
    }

    // Loaded entries that come after the given first page. Empty when the page and
    // the loaded list do not overlap, because there would be a gap in between.
    _olderThanPage(page) {
        const ids = new Set(page.map(n => n.id));
        let last = -1;
        this.notifications.forEach((n, i) => { if (ids.has(n.id)) last = i; });
        return last === -1 ? [] : this.notifications.slice(last + 1);
    }

    mapNotificationType(apiType) {
        const typeMap = {
            // Transactions
            "payment_reminder": "transactions", "payment_received": "transactions",
            "payment_recorded": "transactions", "payment_sent": "transactions",
            "payment_due": "transactions", "payment_due_soon": "transactions",
            "payment_late": "transactions", "mora_applied": "transactions",
            "deposit_confirmed": "transactions", "deposit_rejected": "transactions",
            "withdrawal_completed": "transactions", "withdrawal_requested": "transactions",
            "payout_ready": "transactions", "payout_requested": "transactions",
            "payout_approved": "transactions", "payout_processed": "transactions",
            "payout_confirmed": "transactions", "payout_rejected": "transactions",
            "payout_reminder": "transactions", "distribution_executed": "transactions",
            "commission_request": "transactions", "commission_response": "transactions",
            // Tandas
            "lottery_scheduled": "tandas", "lottery_starting": "tandas",
            "lottery_completed": "tandas", "lottery_turn_assigned": "tandas",
            "lottery_executed": "tandas", "lottery_cancelled": "tandas",
            "lottery_reset": "tandas", "lottery_result": "tandas",
            "lottery_skipped": "tandas", "lottery_failed": "tandas",
            "turn_assigned": "tandas", "turn_updated": "tandas",
            "tanda_joined": "tandas", "tanda_created": "tandas",
            "tanda_starting": "tandas", "tanda_scheduled": "tandas",
            // Social
            "group_update": "social", "group_joined": "social",
            "group_rejected": "social", "group_invitation": "social",
            "group_invited": "social", "group_full": "social",
            "group_full_member": "social", "invitation": "social",
            "member_joined": "social", "member_left": "social",
            "member_request_pending": "social", "member_auto_approved": "social",
            "member_approved": "social", "membership_reactivated": "social",
            "member_suspended": "social", "member_reactivated": "social",
            "extension_requested": "social", "extension_approved": "social",
            "extension_rejected": "social", "mention": "social",
            "achievement": "social", "referral_success": "social",
            // System
            "security_alert": "system", "system_notice": "system",
            "compliance_alert": "system", "suspension_warning": "system",
            "suspension_recommended": "system", "join_error": "system",
            "kyc_approved": "system", "kyc_pending_review": "system",
            "recruitment_starting": "system", "recruitment_halfway": "system",
            "recruitment_almost_full": "system", "recruitment_urgent": "system",
            "recruitment_reminder": "system",
            // v4.16.12: Social
            "new_follower": "social", "social_repost": "social",
            "follow_request": "social", "connect_request": "social",
            "social_like": "social", "social_comment": "social",
            // comments-polish 2026-10-14: comment reply/mention are social
            "comment_mention": "social", "social_reply": "social",
            // v4.16.12: Loans
            "loan_payment": "transactions", "loan_payment_request": "transactions",
            "loan_coordinator_alert": "transactions", "loan_plan_created": "transactions",
            "loan_plan_defaulted": "transactions",
            // v4.16.12: Group intelligence
            "group_milestone": "social", "creator_nudge": "system",
            "creator_nudge_verify": "system", "creator_nudge_empty": "system",
            "creator_nudge_progress": "system", "creator_nudge_almost": "system",
            "creator_nudge_pending": "system",
            // v4.16.12: Other
            "turn_reminder": "tandas", "suspension_recommendation": "system",
            // Marketplace / Tienda (2026-10-26): interacciones de tienda y reservas
            // que antes caian en el default "system". Categoria nueva "store"
            // (requiere una pestana "Tienda" para poder filtrarse; hasta entonces
            // aparecen bajo "Todo" y ya NO quedan rotuladas como "Sistema").
            "store_contact": "store", "store_visit": "store",
            "contact_reveal": "store", "booking_confirmed": "store",
            "booking_rescheduled": "store", "booking_reminder": "store",
            "calendar_disconnected": "store",
            // Social: respuesta a tu historia (como social_reply / social_comment)
            "story_reply": "social",
            // --- Mapeo completo (2026-10-26, decision founder): todos los tipos
            //     reales a las 7 categorias; nada real cae a "system" por default ---
            // Pagos / transactions
            "payment_anomaly": "transactions", "grace_expiring": "transactions",
            // 2026-11-02: aviso "estás en gracia" (fintech #556) y pago declarado por confirmar
            "payment_grace": "transactions", "payment_declared": "transactions",
            "aporte_upcoming": "transactions", "subscription_expired": "transactions",
            "nav_update": "transactions",
            "loan_approved": "transactions", "loan_rejected": "transactions",
            "loan_request": "transactions", "loan_written_off": "transactions",
            "loan_interest_residual": "transactions", "loan_config_updated": "transactions",
            "disbursement_request": "transactions", "disbursement_approved": "transactions",
            "disbursement_rejected": "transactions", "disbursement_fulfilled": "transactions",
            "investment_exit": "transactions", "investment_dissolved": "transactions",
            "receipt_confirm_request": "transactions", "receipt_confirm_reminder": "transactions",
            "cycle_payout_overdue": "transactions", "cycle_ready_beneficiary": "transactions",
            "cycle_ready_to_distribute": "transactions",
            // Tandas
            "lottery_confirmation_request": "tandas", "lottery_confirmation_reminder": "tandas",
            "cycle_started": "tandas", "tanda_activated": "tandas",
            "tanda_completed_member": "tandas", "turn_upcoming": "tandas",
            "position_assigned": "tandas", "positions_complete": "tandas",
            // Social (incluye gobernanza comunitaria que NO es disputa)
            "coordinator_feedback": "social", "group_dissolved": "social",
            "group_meeting_live": "social", "group_meeting_reminder": "social",
            "group_action_assigned": "social", "member_removed": "social",
            "join_request_sent": "social", "group_motion_open": "social",
            "group_health_critical": "social", "group_health_warning": "social",
            "member_churn_alert": "social",
            // Moderacion (acciones de moderacion + disputas/reclamos/apelaciones)
            "moderation_action": "moderation",
            "ownership_claimed": "moderation", "ownership_claim_opened": "moderation",
            "ownership_claim_rejected": "moderation", "ownership_claim_vote": "moderation",
            "group_claim_escalated": "moderation", "group_claim_responded": "moderation",
            // Sistema (genuinos: cuenta / seguridad / nudges de crecimiento)
            "password_changed": "system", "email_changed": "system",
            "id_verification_requested": "system", "kyc_rejected": "system",
            "verification": "system", "admin_alert": "system",
            "admin_request_resubmit": "system", "engagement_nudge": "system",
            "invite_pending_nudge": "system", "reactivation_campaign": "system",
            "near_activation": "system"
        };
        const _exact = typeMap[apiType];
        if (_exact) return _exact;
        // appeal_* es un tipo DINAMICO (concatenado en backend) -> Moderacion
        if (typeof apiType === "string" && apiType.indexOf("appeal_") === 0) return "moderation";
        return "system";
    }

    isUrgentType(apiType) {
        return ["security_alert", "payment_due", "payment_overdue", "suspension_warning",
            "mora_applied", "suspension_recommended", "compliance_alert", "payment_late",
            "loan_plan_defaulted", "suspension_recommendation", "loan_coordinator_alert"].includes(apiType);
    }

    getIconForType(type) {
        const iconMap = {
            "payment_reminder": "💰", "payment_received": "✅", "payment_recorded": "📝",
            "payment_sent": "📤", "payment_due": "⏰", "payment_due_soon": "⏰",
            "payment_late": "⚠️", "mora_applied": "⚠️",
            "deposit_confirmed": "✅", "deposit_rejected": "❌",
            "withdrawal_completed": "💸", "withdrawal_requested": "📤",
            "suspension_warning": "🚨", "suspension_recommended": "⚠️",
            "member_suspended": "🔒", "member_reactivated": "✅",
            "compliance_alert": "🚨",
            "group_update": "📢", "group_joined": "✅", "group_rejected": "❌",
            "group_message": "💬", "group_announcement": "📣",
            "group_invitation": "💌", "group_invited": "💌",
            "group_full": "🎉", "group_full_member": "👥",
            "join_error": "⚠️",
            "member_joined": "👋", "member_request_pending": "📋",
            "member_auto_approved": "⚡", "member_approved": "✅",
            "membership_reactivated": "🔓", "mention": "💬",
            "invitation": "📩",
            "commission_request": "💼", "commission_response": "📩",
            "turn_assigned": "🎯", "turn_updated": "🔄",
            "tanda_starting": "🚀", "tanda_scheduled": "📅",
            "tanda_joined": "👥", "tanda_created": "🆕",
            "lottery_scheduled": "📅", "lottery_starting": "🎰",
            "lottery_completed": "🎉", "lottery_turn_assigned": "🎯",
            "lottery_executed": "🎲", "lottery_cancelled": "🚫",
            "lottery_reset": "🔄", "lottery_result": "🎰",
            "lottery_skipped": "⚠️", "lottery_failed": "❌",
            "extension_requested": "📝", "extension_approved": "✅",
            "extension_rejected": "❌",
            "payout_ready": "🎉", "payout_requested": "📤",
            "payout_approved": "✅", "payout_processed": "💸",
            "payout_confirmed": "🎊", "payout_rejected": "❌",
            "payout_reminder": "⏰", "distribution_executed": "💰",
            "kyc_approved": "🛡️", "kyc_pending_review": "🔍",
            "recruitment_starting": "🚀", "recruitment_halfway": "📢",
            "recruitment_almost_full": "🔥", "recruitment_urgent": "⏰",
            "recruitment_reminder": "📣", "referral_success": "🎉",
            "achievement": "🏆",
            "security_alert": "🚨", "system_notice": "📢",
            // v4.16.12
            "new_follower": "👤", "social_repost": "🔄",
            "follow_request": "👤", "connect_request": "🤝",
            "social_like": "❤️", "social_comment": "💬",
            "comment_mention": "🗨️", "social_reply": "↩️",
            "loan_payment": "💳", "loan_payment_request": "📋",
            "loan_coordinator_alert": "⚠️", "loan_plan_created": "📝",
            "loan_plan_defaulted": "🚨",
            "group_milestone": "🎯", "creator_nudge": "💡",
            "creator_nudge_verify": "📧", "creator_nudge_empty": "👥",
            "creator_nudge_progress": "📊", "creator_nudge_almost": "🔥",
            "creator_nudge_pending": "📋",
            "turn_reminder": "⏰", "suspension_recommendation": "🚨",
            // Slice 3a: workforce / equipo (shifts, memos, invites, attendance)
            "shift_assigned": "📅", "shift_open": "🆕", "shift_reminder": "⏰",
            "shift_updated": "🔄", "shift_cancelled": "🚫", "shift_comment": "💬",
            "shift_off": "🌴", "shift_vacation": "🏖️",
            "shift_open_uncovered": "⚠️",
            "shift_claim_applied": "🙋", "shift_claim_approved": "✅",
            "shift_claim_rejected": "❌",
            "team_memo": "📢", "team_invite": "✉️", "attendance_enabled": "🕒",
            // Marketplace / Tienda + moderacion + historia (2026-10-26)
            "store_contact": "✉️", "store_visit": "👀", "contact_reveal": "📇",
            "booking_confirmed": "📅", "booking_rescheduled": "🔄",
            "booking_reminder": "⏰", "calendar_disconnected": "📆",
            "moderation_action": "🛡️", "story_reply": "📖",
            // Mapeo completo 2026-10-26 (decision founder)
            "payment_anomaly": "⚠️", "grace_expiring": "⏳",
            "payment_grace": "⏳", "payment_declared": "🧾",
            "aporte_upcoming": "📅", "subscription_expired": "💳",
            "nav_update": "📊",
            "loan_approved": "✅", "loan_rejected": "❌",
            "loan_request": "📋", "loan_written_off": "✍️",
            "loan_interest_residual": "💵", "loan_config_updated": "⚙️",
            "disbursement_request": "📋", "disbursement_approved": "✅",
            "disbursement_rejected": "❌", "disbursement_fulfilled": "💸",
            "investment_exit": "💸", "investment_dissolved": "💼",
            "receipt_confirm_request": "🧾", "receipt_confirm_reminder": "⏰",
            "cycle_payout_overdue": "⏰", "cycle_ready_beneficiary": "🎁",
            "cycle_ready_to_distribute": "💰",
            "lottery_confirmation_request": "🎰", "lottery_confirmation_reminder": "⏰",
            "cycle_started": "🔄", "tanda_activated": "🚀",
            "tanda_completed_member": "🎉", "turn_upcoming": "⏳",
            "position_assigned": "🎯", "positions_complete": "✅",
            "coordinator_feedback": "⭐", "group_dissolved": "🚫",
            "group_meeting_live": "🔴", "group_meeting_reminder": "📅",
            "group_action_assigned": "📌", "member_removed": "👋",
            "join_request_sent": "📨", "group_motion_open": "🗳️",
            "group_health_critical": "🔴", "group_health_warning": "🟡",
            "member_churn_alert": "📉",
            "ownership_claimed": "🏷️", "ownership_claim_opened": "📂",
            "ownership_claim_rejected": "❌", "ownership_claim_vote": "🗳️",
            "group_claim_escalated": "⚖️", "group_claim_responded": "💬",
            "password_changed": "🔑", "email_changed": "📧",
            "id_verification_requested": "🪪", "kyc_rejected": "❌",
            "verification": "🔢", "admin_alert": "🚨",
            "admin_request_resubmit": "🔁", "engagement_nudge": "👋",
            "invite_pending_nudge": "⏳", "reactivation_campaign": "📣",
            "near_activation": "🔥"
        };
        const _ic = iconMap[type];
        if (_ic) return _ic;
        if (typeof type === "string" && type.indexOf("appeal_") === 0) return "⚖️";
        return "🔔";
    }

    // Slice 3a: sanitize a backend-provided action_url so only INTERNAL same-site
    // routes are ever navigated to. Rejects external http(s)://, protocol-relative
    // //host, javascript:/data:/mailto: and any other scheme. Returns the clean
    // route or null. Allows leading-slash paths (/mis-turnos.html) and relative
    // .html pages (invitaciones.html?token=...).
    safeUrl(url) {
        if (typeof url !== 'string') return null;
        const u = url.trim();
        if (!u) return null;
        // Reject control chars / whitespace (defeats obfuscated schemes), and backslashes:
        // browsers read "/\host" as "//host"
        if (/[\u0000-\u001f\s\\]/.test(u)) return null;
        // Reject protocol-relative //host and backslash tricks
        if (u.startsWith('//') || u.startsWith('\\')) return null;
        // Reject anything carrying an explicit scheme (http:, javascript:, data:, mailto:, ...)
        if (/^[a-z][a-z0-9+.\-]*:/i.test(u)) return null;
        // Accept leading-slash absolute path within the site
        if (u.startsWith('/')) return u;
        // Accept a relative page reference (foo.html, foo.html?x=y, foo.html#frag)
        if (/^[a-z0-9._\-\/]+\.html(\?[^\s]*)?(#[^\s]*)?$/i.test(u)) return u;
        return null;
    }

    getNavigationUrl(notification) {
        const data = notification.data || {};
        const type = notification.originalType || notification.type;

        // Group invitation → invitaciones.html with token if available
        if (type === 'group_invitation' || type === 'group_invited' || type === 'invitation') {
            const token = data.invitation_token || data.token;
            return token ? ('invitaciones.html?token=' + encodeURIComponent(token)) : 'invitaciones.html';
        }
        const gid = data.group_id ? encodeURIComponent(data.group_id) : '';
        const groupUrl = gid ? 'groups-advanced-system.html?group=' + gid : 'groups-advanced-system.html';
        // 2026-11-02: un miembro avisó que pagó -> Gestionar → Pagos por confirmar.
        if (type === 'payment_declared' && gid) return '/gestionar/' + gid + '?tab=pagos';
        // Chat de grupo (slice 3, 2026-09-20): mensajes y anuncios abren el detalle directo en la tab Chat.
        if (type === 'group_message' || type === 'group_announcement') return groupUrl + (gid ? '&tab=chat' : '');

        // Wallet / financial → wallet page
        const walletTypes = ['deposit_confirmed', 'deposit_rejected', 'withdrawal_completed',
            'withdrawal_requested', 'payout_ready', 'payout_requested', 'payout_approved',
            'payout_processed', 'payout_confirmed', 'payout_rejected', 'payout_reminder'];
        if (walletTypes.includes(type)) return 'my-wallet.html?tab=transactions';

        // Payment types → group context (not wallet)
        const paymentTypes = ['payment_reminder', 'payment_received', 'payment_recorded',
            'payment_sent', 'payment_due', 'payment_due_soon', 'payment_late',
            'payment_grace', 'grace_expiring',
            'mora_applied', 'distribution_executed', 'commission_request', 'commission_response',
            'loan_payment', 'loan_payment_request', 'loan_coordinator_alert',
            'loan_plan_created', 'loan_plan_defaulted'];
        if (paymentTypes.includes(type)) return groupUrl;

        // Tanda / lottery / group
        const tandaTypes = ['lottery_scheduled', 'lottery_starting', 'lottery_completed',
            'lottery_turn_assigned', 'lottery_executed', 'lottery_cancelled', 'lottery_reset',
            'lottery_result', 'lottery_skipped', 'lottery_failed', 'turn_assigned', 'turn_updated',
            'turn_reminder', 'tanda_joined', 'tanda_created', 'tanda_starting', 'tanda_scheduled',
            'group_update', 'group_joined', 'group_rejected',
            'group_full', 'group_full_member', 'group_milestone', 'invitation'];
        if (tandaTypes.includes(type)) return groupUrl;

        // Member management → group context
        const memberTypes = ['member_joined', 'member_left', 'member_request_pending',
            'member_auto_approved', 'member_approved', 'membership_reactivated',
            'member_suspended', 'member_reactivated', 'extension_requested',
            'extension_approved', 'extension_rejected', 'suspension_warning',
            'suspension_recommended', 'suspension_recommendation'];
        if (memberTypes.includes(type)) return groupUrl;

        // Comment reply / mention → deep-link to the post (social-feed reads ?event= and
        // opens its detail, which shows the comments). Mirrors social_comment's social
        // category + icon; data carries event_id + comment_id (no comment-param consumer yet).
        const commentDeepLinkTypes = ['comment_mention', 'social_reply'];
        if (commentDeepLinkTypes.includes(type)) {
            const ev = data.event_id ? encodeURIComponent(data.event_id) : '';
            return ev ? ('home-dashboard.html?event=' + ev) : 'home-dashboard.html';
        }

        // Social → home feed
        const socialTypes = ['new_follower', 'social_repost', 'social_like', 'social_comment'];
        if (socialTypes.includes(type)) return 'home-dashboard.html';

        // Creator nudges → groups page
        if (type.startsWith('creator_nudge')) return groupUrl;
        if (type.startsWith('recruitment_')) return groupUrl;

        // Security
        if (type === 'security_alert' || type === 'compliance_alert') return 'mi-perfil.html';

        // Achievement / referral
        if (type === 'achievement' || type === 'referral_success') return 'mi-perfil.html';

        // Slice 3a: general fallback for any type not mapped above (all workforce/equipo
        // notifications, and any future type) — honor the backend-provided action_url,
        // sanitized to internal same-site routes only. Falls back to null if absent/unsafe.
        if (data && data.action_url) return this.safeUrl(data.action_url);
        // follow_request and connect_request send "url" instead
        if (data && data.url) return this.safeUrl(data.url);

        return null;
    }

    loadFromLocalStorage() {
        const stored = localStorage.getItem(this.storageKey);
        if (stored) {
            try { this.notifications = JSON.parse(stored); } catch (e) { this.notifications = []; }
        } else {
            this.notifications = [];
        }
        this.updateUnreadCount();
        this.renderNotifications();
    }

    saveToLocalStorage() {
        try { localStorage.setItem(this.storageKey, JSON.stringify(this.notifications.slice(0, 100))); } catch (e) {}
    }

    readStoredObject(key) {
        try {
            const value = JSON.parse(localStorage.getItem(key) || "{}");
            return value && typeof value === "object" && !Array.isArray(value) ? value : {};
        } catch (e) {
            return {};
        }
    }

    // Keeps the newest `max` entries (by t) and writes them back
    writeStoredObject(key, value, max) {
        Object.keys(value)
            .sort((a, b) => (value[b].t || 0) - (value[a].t || 0))
            .slice(max)
            .forEach(k => delete value[k]);
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }

    // ===== GROUPING (#268) =====

    // Types where a person did something. The API sends that person's id in `data`, but
    // the name only inside a text (`name`: which field, and the pattern). So people are
    // told apart by id, and the name is for display only.
    // target "self": the notification is about the user. action: [one person, several].
    _getActorSpec(type) {
        const specs = {
            "group_invitation": {
                actor: "inviter_id", target: "group_id",
                name: ["message", /^(.+?)\s+te (?:ha invitado|invitó)\s/],
                action: ["te invitó a {group}", "te invitaron a {group}"]
            },
            "new_follower": {
                actor: "follower_id", target: "self",
                name: ["message", /^(.+?)\s+empez[oó] a seguirte/],
                action: ["empezó a seguirte", "empezaron a seguirte"]
            },
            "follow_request": {
                actor: "requester_id", target: "self",
                name: ["message", /^(.+?)\s+quiere seguirte/],
                action: ["quiere seguirte", "quieren seguirte"]
            },
            "connect_request": {
                actor: "visitor_id", target: "self",
                name: ["title", /^(.+?)\s+quiere conectar con/],
                action: ["quiere conectar con vos", "quieren conectar con vos"]
            }
        };
        return specs[type] || null;
    }

    // The name, or "" when the text has another shape or the user has no name set
    _parseActorName(notification, [field, pattern]) {
        const match = String(notification[field] || "").trim().slice(0, 100).match(pattern);
        const name = match ? match[1].trim() : "";
        return name.length > 60 || /^alguien$/i.test(name) ? "" : name;
    }

    // Social types have no known actor field. A title like "Ana comentó tu publicación"
    // still gives { name, action }; any other title returns null.
    _parseActorTitle(title) {
        const text = String(title || "").replace(/^[^\p{L}\p{N}@]+/u, "").trim();
        const match = text.match(/^(\S.{0,58}?)\s+((?:ahora |ya )?(?:te |le |se |nos )?(?:\p{Ll}*ó|dio|sigue|quiere|pide|solicita)(?=\s|$).*)$/u);
        if (!match) return null;
        // "Te respondió Ana", "Tu grupo se completó": the first word is not a name
        if (/^(a|el|la|los|las|un|una|te|se|le|tu|tus|nuev[oa]s?|alguien)(\s|$)/i.test(match[1])) return null;
        return { name: match[1], action: match[2] };
    }

    // What a notification can be grouped by, or null to always show it on its own
    _getGroupInfo(notification) {
        const type = notification.originalType || notification.type || "";
        const data = notification.data || {};
        const spec = this._getActorSpec(type);

        if (spec) {
            const target = spec.target === "self" ? "self" : data[spec.target];
            if (!target || !data[spec.actor]) return null;
            // al grupo "Los Pinos", or: te invitó a «Los Pinos» (L. 4,200 ...)
            const group = String(notification.message || "").slice(0, 500).match(/al grupo "(.+)"|te invitó a «(.+?)»/);
            return {
                key: [type, target].join("|"),
                action: spec.action,
                actorId: String(data[spec.actor]),
                actorName: this._parseActorName(notification, spec.name),
                groupName: group ? group[1] || group[2] : ""
            };
        }

        const target = data.event_id || data.group_id;
        const label = String(notification.title || "").split(" — ")[0];
        if (!target || !label) return null;

        const social = ["social_like", "social_comment", "social_repost", "social_reply", "comment_mention"].includes(type);
        const parsed = social ? this._parseActorTitle(label) : null;
        if (parsed) {
            return {
                key: [type, target, parsed.action].join("|"),
                action: [parsed.action, this._pluralizeAction(parsed.action)],
                actorId: parsed.name,
                actorName: parsed.name
            };
        }
        // Progress updates replace each other, so they collapse even when titles differ
        const progress = ["turn_updated", "recruitment_starting", "recruitment_halfway",
            "recruitment_almost_full", "recruitment_urgent"].includes(type);
        return { key: [type, target, progress ? "" : label].join("|"), label: label };
    }

    // Turns a list (newest first) into entries of 1..n members. A group spans at most
    // 24 hours, counted back from its newest member; older ones start the next group.
    groupNotifications(list) {
        const current = new Map();
        const entries = [];
        const lastLoaded = this.notifications[this.notifications.length - 1];
        const loadedUntil = lastLoaded ? new Date(lastLoaded.time).getTime() : 0;

        list.forEach(n => {
            const info = this._getGroupInfo(n);
            const time = new Date(n.time).getTime();
            if (!info || !Number.isFinite(time)) {
                entries.push({ members: [n], info: null });
                return;
            }
            let entry = current.get(info.key);
            if (!entry || entry.newest - time >= this.groupWindowMs) {
                const index = entry ? entry.index + 1 : 0;
                entry = { id: info.key + "#" + index, index: index, info: info, newest: time, members: [] };
                // open: the server may have more members that are not loaded yet
                entry.open = !this.loadedAll && loadedUntil > time - this.groupWindowMs;
                current.set(info.key, entry);
                entries.push(entry);
            }
            entry.members.push(n);
        });
        return entries;
    }

    _findGroup(notificationId) {
        return this.groupNotifications(this.notifications)
            .find(e => e.members.some(n => String(n.id) === String(notificationId)));
    }

    // "te sigue" -> "te siguen", "te invitó a X" -> "te invitaron a X"
    _pluralizeAction(action) {
        const words = action.split(" ");
        const i = words.findIndex(w => !["ahora", "ya", "te", "le", "se", "nos"].includes(w));
        if (i === -1) return action;
        const irregular = { "dio": "dieron", "envió": "enviaron" };
        words[i] = irregular[words[i]] || words[i].replace(/ió$/, "ieron").replace(/ó$/, "aron").replace(/([ae])$/, "$1n");
        return words.join(" ");
    }

    getGroupTitle(entry) {
        const total = entry.members.length + (entry.open ? "+" : "");
        if (!entry.info.actorId) {
            return entry.info.label + " (" + total + " notificaciones)";
        }
        const actors = new Map(); // id -> name, or "" when no text gives it
        let groupName = "";
        entry.members.forEach(n => {
            const info = this._getGroupInfo(n);
            if (!actors.get(info.actorId)) actors.set(info.actorId, info.actorName);
            groupName = groupName || info.groupName;
        });
        const names = Array.from(actors.values()).filter(Boolean).slice(0, 2);
        const action = entry.info.action[actors.size > 1 ? 1 : 0]
            .replace("{group}", () => groupName || "un grupo");

        if (actors.size === 1) {
            return (names[0] || "Alguien") + " " + action + " (" + total + " notificaciones)";
        }
        if (!names.length) return "Varias personas " + action;
        const others = actors.size - names.length;
        if (!others && !entry.open) return names[0] + " y " + names[1] + " " + action;
        const more = others ? others + (entry.open ? "+" : "") + " más" : "más personas";
        return names.join(", ") + " y " + more + " " + action;
    }

    toggleGroup(groupId) {
        if (this.groupMeta[groupId]) {
            delete this.groupMeta[groupId];
        } else {
            this.groupMeta[groupId] = { shown: this.groupPageSize, t: Date.now() };
        }
        this.writeStoredObject(this.groupMetaKey, this.groupMeta, 50);
        this.renderNotifications();
    }

    // Shows 20 more members, and fetches them first when they are not loaded yet
    async showMoreInGroup(groupId, notificationId) {
        const meta = this.groupMeta[groupId];
        if (!meta || this._groupLoading.has(groupId)) return;
        this._groupLoading.add(groupId);
        this.renderNotifications();
        const loaded = await this._loadGroupMembers(notificationId, meta.shown + this.groupPageSize);
        this._groupLoading.delete(groupId);
        meta.shown += this.groupPageSize;
        this.writeStoredObject(this.groupMetaKey, this.groupMeta, 50);
        this.renderNotifications();
        if (!loaded) this.showToast({ type: "error", message: "No se pudieron cargar más notificaciones" });
    }

    // The API has no filter by type, so this loads the next pages until the group
    // has enough members or its 24 hours are complete
    async _loadGroupMembers(notificationId, wanted) {
        for (let i = 0; i < 25; i++) {
            const group = this._findGroup(notificationId);
            if (!group || !group.open || group.members.length >= wanted) return true;
            if (!(await this.loadNotificationsFromAPI(true, this.groupPageSize))) return false;
        }
        return true;
    }

    // ===== INLINE ACTIONS (#268) =====

    // The buttons for one notification: [{ action, label, primary }]
    getInlineActions(notification) {
        const type = notification.originalType || notification.type || "";
        const data = notification.data || {};
        const state = this._actionState.get(String(notification.id));

        if (this._getDecisionRequest(notification, "accept")) {
            if (state === "join") {
                return [
                    { action: "nc-accept", label: "Confirmar", primary: true },
                    { action: "nc-cancel", label: "Cancelar" }
                ];
            }
            return [
                state === "review" || this._isReservedSpot(data)
                    ? { action: "nc-view", label: "Revisar condiciones", primary: true }
                    : { action: "nc-accept", label: "Aceptar", primary: true },
                { action: "nc-decline", label: state === "confirm" ? "¿Rechazar? Confirmar" : "Rechazar" }
            ];
        }
        if (type === "payment_due" && data.group_id) {
            return [{ action: "nc-pay", label: "Pagar", primary: true }];
        }
        return this.getNavigationUrl(notification) ? [{ action: "nc-view", label: "Ver" }] : [];
    }

    // URL and body for accept/decline, or null when the type has no decision
    _getDecisionRequest(notification, decision) {
        const type = notification.originalType || notification.type || "";
        const data = notification.data || {};

        if (type === "group_invitation") {
            const token = data.invitation_token || data.token;
            const url = "/api/invitations/token/" + encodeURIComponent(token);
            return token ? { url: url + "/" + decision, body: {}, noticeUrl: url + "/entry-notice", token: token } : null;
        }
        const kinds = { "follow_request": ["follow", data.requester_id], "connect_request": ["connect", data.visitor_id] };
        const kind = kinds[type];
        if (!kind || !kind[1]) return null;
        return {
            url: "/api/connect/requests/decide",
            body: { kind: kind[0], user_id: kind[1], action: decision }
        };
    }

    // "Te reservaron un lugar": accepting files a claim and records that the user saw a
    // text about debts of that spot. Only invitaciones.html shows that text.
    _isReservedSpot(data) {
        return data.via === "placeholder_claim" || Boolean(data.claim_stage);
    }

    // A reminder carries the token of its invitation, so one answer settles both
    _resultKey(notification) {
        const type = notification.originalType || notification.type || "";
        const data = notification.data || {};
        const token = type === "group_invitation" && (data.invitation_token || data.token);
        return token ? "invitation:" + token : String(notification.id);
    }

    _actionsHtml(notification) {
        const id = String(notification.id);
        const stored = this.actionResults[this._resultKey(notification)];
        if (stored) {
            const labels = {
                accept: "✓ Aceptada", decline: "Rechazada",
                pending: "Pendiente de aprobación", handled: "Ya resuelta"
            };
            return `<div class="notification-actions"><span class="nc-action-result" role="status" tabindex="-1">${this.escapeHtml(labels[stored.result] || labels.handled)}</span></div>`;
        }

        const state = this._actionState.get(id) || "";
        const loading = state.startsWith("loading:") ? state.slice(8) : ""; // aria-disabled keeps the keyboard focus
        const note = state === "join"
            ? `<p class="nc-action-note" id="nc-note-${this.escapeHtml(id)}">Vas a unirte a este grupo. No pide aportes de dinero. ¿Confirmás?</p>` : "";
        const buttons = this.getInlineActions(notification).map(a => `
            <button class="nc-action-btn${a.primary ? " primary" : ""}" data-action="${a.action}"${loading ? ' aria-disabled="true"' : ""}${note && a.primary ? ` aria-describedby="nc-note-${this.escapeHtml(id)}"` : ""}>
                ${loading === a.action ? '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ' : ""}${this.escapeHtml(a.label)}
            </button>`).join("");
        return buttons ? `<div class="notification-actions">${note}${buttons}</div>` : "";
    }

    runInlineAction(notificationId, action) {
        const notification = this.notifications.find(n => String(n.id) === String(notificationId));
        if (!notification) return;
        const id = String(notification.id);
        const state = this._actionState.get(id) || "";
        if (state.startsWith("loading:") || this.actionResults[this._resultKey(notification)]) return;

        // Another tab logged in with a different account: that account must not
        // answer the invitations that are still on this screen
        if ((action === "nc-accept" || action === "nc-decline")
            && this._listAccount !== null && this._listAccount !== this._tokenAccount()) {
            window.location.reload();
            return;
        }
        // The second half of a double tap is not an answer to the question it brought up
        const age = Date.now() - (this._askedAt.get(id) || 0);
        if ((state === "join" || state === "confirm") && age < 400) return;

        if (action === "nc-accept") {
            const confirmed = state === "join";
            if (notification.originalType !== "group_invitation" || (confirmed && age < this.noticeMaxAgeMs)) {
                return this._decide(notification, "accept");
            }
            return this._checkEntryNotice(notification, confirmed);
        }
        if (action === "nc-cancel") {
            this._actionState.delete(id);
            this.renderNotifications();
            return;
        }
        if (action === "nc-pay") return this._openPayment(notification);
        if (action === "nc-view") {
            this.markAsRead(id);
            window.location.href = this.getNavigationUrl(notification);
            return;
        }
        if (action !== "nc-decline") return;

        // A declined invitation cannot be taken back, so it needs a second tap,
        // like the confirm dialog in invitaciones.html. Requests do not ask there either.
        if (notification.originalType === "group_invitation" && state !== "confirm") {
            this._actionState.set(id, "confirm");
            this._askedAt.set(id, Date.now());
            this.renderNotifications();
            setTimeout(() => {
                if (this._actionState.get(id) !== "confirm") return;
                if (state) this._actionState.set(id, state); else this._actionState.delete(id);
                this.renderNotifications();
            }, 5000);
            return;
        }
        return this._decide(notification, "decline");
    }

    // The user id in the current token, or "" when there is none
    _tokenAccount() {
        try {
            const token = localStorage.getItem("auth_token") || localStorage.getItem("authToken");
            const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
            return String(payload.user_id || payload.userId || payload.sub || "");
        } catch (e) {
            return "";
        }
    }

    // The same question invitaciones.html asks the server before it accepts. Only a group
    // without an entry notice can be joined from here, after the confirmation that the page
    // shows for it too. Everything else is read and accepted there.
    async _checkEntryNotice(notification, confirmed) {
        const id = String(notification.id);
        const request = this._getDecisionRequest(notification, "accept");
        if (this._isReservedSpot(notification.data || {})) {
            this._actionState.set(id, "review");
            return this.runInlineAction(id, "nc-view");
        }

        this._actionState.set(id, "loading:nc-accept");
        this.renderNotifications();
        const answer = await this._callApi("GET", request.noticeUrl);

        if (answer.ok && answer.data.required === false && !answer.data.claim_stage) {
            if (confirmed) return this._decide(notification, "accept");
            this._actionState.set(id, "join");
            this._askedAt.set(id, Date.now());
            this.renderNotifications();
            return;
        }
        if (answer.ok) {
            this._actionState.set(id, "review");
            this.renderNotifications();
            // Closed in the meantime: do not pull the user away from the page, the button stays
            const panel = document.getElementById("notificationPanel");
            if (this.historyPage || (panel && panel.classList.contains("active"))) this.runInlineAction(id, "nc-view");
            return;
        }

        const answered = await this._isAnswered(request, answer);
        this._actionState.delete(id);
        if (answered) return this._storeResult(notification, "handled", !notification.read);
        this.renderNotifications();
        this.showToast({
            type: "error",
            message: answer.status ? "No se pudo cargar el aviso del grupo. Intenta de nuevo." : "Sin conexión. Intenta de nuevo."
        });
    }

    // Accepted or declined before, for example in invitaciones.html. The error of the
    // accept call has no code for that, so the list of received invitations decides.
    async _isAnswered(request, answer) {
        if (!request.token || ![400, 404, 409, 410].includes(answer.status)) return false;
        const received = (await this._callApi("GET", "/api/invitations/my-received")).data.invitations;
        return Array.isArray(received) && received.some(i =>
            i && i.token === request.token && (i.status === "accepted" || i.status === "declined"));
    }

    _storeResult(notification, result, wasUnread) {
        const id = String(notification.id);
        this.actionResults[this._resultKey(notification)] = { result: result, t: Date.now() };
        this.writeStoredObject(this.actionsKey, this.actionResults, 200);
        this._setRead([id], true);
        if (wasUnread) this._postRead([id]); else this._settleWrites([id]);
    }

    // Optimistic: read and "loading" at once, rolled back when the request fails
    async _decide(notification, decision) {
        const id = String(notification.id);
        const request = this._getDecisionRequest(notification, decision);
        const wasUnread = !notification.read;
        const before = this._actionState.get(id) === "review" ? "review" : null;

        this._actionState.set(id, "loading:nc-" + decision);
        this._setRead([id], true);

        const answer = await this._sendDecision(request);
        this._actionState.delete(id);

        if (answer.result) {
            this._storeResult(notification, answer.result === "ok" ? decision : answer.result, wasUnread);
            if (answer.message) this.showToast({ type: "success", message: answer.message });
            return;
        }

        if (answer.review || before) this._actionState.set(id, "review");
        this._setRead([id], !wasUnread);
        this._settleWrites([id]);
        this.showToast({ type: answer.review ? "warning" : "error", message: answer.message });
    }

    // Returns { result: "ok" | "pending" | "handled", message } or { review, message }
    async _sendDecision(request) {
        const answer = await this._callApi("POST", request.url, request.body);
        if (!answer.status) return { message: "Sin conexión. Intenta de nuevo." };

        const data = answer.data;
        if (answer.ok) {
            // Some groups need the coordinator's approval, so this is not "joined" yet
            const pending = data.pending_approval === true || data.claim_requested === true;
            return { result: pending ? "pending" : "ok", message: pending ? data.message || "Tu coordinador/a tiene que aprobarte" : "" };
        }
        // Already decided somewhere else: done, not an error
        if (answer.status === 404 && answer.codes.includes("REQUEST_NOT_FOUND")) return { result: "handled" };
        // Groups with money ask to accept their terms (and the age, once) first. That
        // consent belongs to invitaciones.html, so it is never sent from here.
        if (answer.codes.includes("ENTRY_NOTICE_REQUIRED") || answer.codes.includes("AGE_REQUIRED")) {
            return { review: true, message: "Antes de entrar, revisa las condiciones del grupo." };
        }
        if (await this._isAnswered(request, answer)) return { result: "handled" };
        return { message: answer.message || "No se pudo completar. Intenta de nuevo." };
    }

    // One API call with a timeout. status 0: no answer. Some errors come as 200 with success: false.
    async _callApi(method, path, body, keepalive = false) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.actionTimeoutMs);
        try {
            const response = await fetch(this.apiBase + path, {
                method: method,
                headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                body: body ? JSON.stringify(body) : undefined,
                keepalive: keepalive,
                signal: controller.signal
            });
            const json = (await response.json().catch(() => null)) || {};
            const data = json.data || {};
            const error = data.error || json.error || {};
            return {
                ok: response.ok && json.success !== false,
                status: response.status,
                data: data,
                codes: [json.code, data.code, error.code, error.details && error.details.code],
                message: typeof error.message === "string" ? error.message : ""
            };
        } catch (e) {
            return { ok: false, status: 0, data: {}, codes: [], message: "" };
        } finally {
            clearTimeout(timer);
        }
    }

    // Only opens the payment modal of the group; the user registers the payment there
    _openPayment(notification) {
        const groupId = String(notification.data.group_id);
        this.markAsRead(notification.id);
        if (typeof window.openPaymentModal === "function") {
            const panel = document.getElementById("notificationPanel");
            if (panel && panel.classList.contains("active")) this.toggle();
            window.openPaymentModal(groupId);
            return;
        }
        window.location.href = "/groups-advanced-system.html?pay=" + encodeURIComponent(groupId);
    }

    // ===== TAB SYNC (#268) =====

    initSync() {
        try {
            this._channel = new BroadcastChannel("notifications");
            this._channel.onmessage = (e) => this._onSyncMessage(e.data);
        } catch (e) {
            // Safari before 15.4 has no BroadcastChannel: use the storage event
            window.addEventListener("storage", (e) => {
                if (e.key !== this.syncKey || !e.newValue) return;
                try { this._onSyncMessage(JSON.parse(e.newValue)); } catch (err) {}
            });
        }

        window.addEventListener("pagehide", () => { this._leftAt = Date.now(); });
        // A page restored by the back button missed the messages in between
        window.addEventListener("pageshow", (e) => {
            if (e.persisted) this.loadNotificationsFromAPI();
        });

        // Some pages set their title late (perfil.html: the user's name)
        const title = document.querySelector("head > title");
        if (title) {
            new MutationObserver(() => this._updateTitle())
                .observe(title, { childList: true, characterData: true, subtree: true });
        }
    }

    // kind: "read" | "unread" | "delete" (with ids), "read-all" or "count"
    _broadcast(kind, ids) {
        const message = { userId: this.userId, kind: kind, ids: ids || [], unread: this.unreadCount };
        if (this._channel) {
            this._channel.postMessage(message);
            return;
        }
        // The storage event only fires when the value changes, so number the messages
        message.n = Date.now() + "-" + (++this._syncCount);
        try { localStorage.setItem(this.syncKey, JSON.stringify(message)); } catch (e) {}
    }

    _onSyncMessage(message) {
        if (!message || message.userId !== this.userId || !Array.isArray(message.ids)) return;
        const ids = new Set(message.ids.map(String));
        // The other tab may still be saving: distrust responses requested before that
        const doneAt = Date.now() + 3000;

        if (message.kind === "read" || message.kind === "unread") {
            const read = message.kind === "read";
            this.notifications.forEach(n => { if (ids.has(String(n.id))) n.read = read; });
            ids.forEach(id => this._recentWrites.set(id, { read: read, doneAt: doneAt }));
        } else if (message.kind === "delete") {
            this.notifications = this.notifications.filter(n => !ids.has(String(n.id)));
            ids.forEach(id => this._recentWrites.set(id, { deleted: true, doneAt: doneAt }));
        } else if (message.kind === "read-all") {
            this.notifications.forEach(n => { n.read = true; });
            this._readAllDoneAt = doneAt;
        }

        this.actionResults = this.readStoredObject(this.actionsKey);
        this._setUnreadTotal(Number(message.unread) || 0);
        this.renderNotifications();
    }

    startPolling() {
        if (!this.pollingEnabled) return;
        this.pollingInterval = setInterval(() => this.loadNotificationsFromAPI(), this.pollIntervalMs);

        // v4.16.12: Auto-toast latest unread notification on page load (improve discovery)
        setTimeout(() => {
            try {
                const unread = (this.notifications || []).filter(n => !n.read);
                if (unread.length > 0 && this._apiLoaded && !this.historyPage && !sessionStorage.getItem('_nc_toast_shown')) {
                    const latest = unread[0];
                    const icon = this.getIconForType(latest.type || latest.originalType);
                    const isUrgent = this.isUrgentType(latest.type || latest.originalType);
                    this.showToast({
                        type: isUrgent ? 'warning' : 'info',
                        title: icon + ' ' + (latest.title || 'Nueva notificacion'),
                        message: latest.message || '',
                        duration: 5000,
                        action: { label: 'Ver', onClick: () => this.openPanel() }
                    });
                    sessionStorage.setItem('_nc_toast_shown', '1');
                }
            } catch (_) {}
        }, 3000);
    }

    stopPolling() {
        if (this.pollingInterval) { clearInterval(this.pollingInterval); this.pollingInterval = null; }
    }

    createPanel() {
        const panel = document.createElement("div");
        panel.id = "notificationPanel";
        panel.className = "notification-panel";
        panel.innerHTML = `
            <div class="notification-header">
                <div class="nc-header-top">
                    <h3><i class="fas fa-bell"></i> Notificaciones <span class="nc-unread-count"></span></h3>
                    <div class="notification-header-actions">
                        <button class="prefs-settings-btn" title="Preferencias" id="openPrefsBtn">
                            <i class="fas fa-cog"></i>
                        </button>
                        <button class="refresh-notifications-btn" title="Actualizar">
                            <i class="fas fa-sync-alt"></i>
                        </button>
                        <button class="close-notification-panel"><i class="fas fa-times"></i></button>
                    </div>
                </div>
                <button class="mark-all-read-btn"><i class="fas fa-check-double"></i> Marcar todo leido</button>
            </div>
            <div class="notification-tabs">${this.getFilterTabsHtml("all")}</div>
            <div class="notification-list" id="notificationList">
                <div class="notification-loading"><i class="fas fa-spinner fa-spin"></i> Cargando...</div>
            </div>
            <div class="notification-footer">
                <button class="nc-load-more-btn" id="ncLoadMoreBtn" style="display:none">Cargar anteriores</button>
                ${this.historyPage ? "" : '<a href="/notificaciones.html">Ver todo el historial</a>'}
                <span class="notification-sync-status"><i class="fas fa-check-circle" style="color:#10b981"></i> Sincronizado</span>
            </div>
        `;
        document.body.appendChild(panel);
    }

    getFilters() {
        return [
            { id: "all", label: "Todo" }, { id: "transactions", label: "Pagos" },
            { id: "tandas", label: "Tandas" }, { id: "social", label: "Social" },
            { id: "store", label: "Tienda" }, { id: "moderation", label: "Moderación" },
            { id: "system", label: "Sistema" }
        ];
    }

    // The same tabs for the panel and notificaciones.html
    getFilterTabsHtml(active) {
        return this.getFilters().map(f => `
                <button class="notification-tab${f.id === active ? " active" : ""}" data-filter="${f.id}">${f.label} <span class="tab-count" data-nc-count="${f.id}"></span></button>`).join("");
    }

    createToastContainer() {
        if (document.getElementById("toastContainer")) return;
        const container = document.createElement("div");
        container.id = "toastContainer";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    createPreferencesModal() {
        if (document.getElementById("notificationPrefsOverlay")) return;
        
        const overlay = document.createElement("div");
        overlay.id = "notificationPrefsOverlay";
        overlay.className = "notification-preferences-overlay";
        overlay.innerHTML = `
            <div class="notification-preferences-modal">
                <div class="prefs-modal-header">
                    <h3><i class="fas fa-sliders-h"></i> Preferencias de Notificaciones</h3>
                    <button class="prefs-modal-close" id="closePrefsBtn"><i class="fas fa-times"></i></button>
                </div>
                <div class="prefs-modal-body" id="prefsModalBody">
                    <div class="prefs-loading">
                        <i class="fas fa-spinner fa-spin"></i>
                    </div>
                </div>
                <div class="prefs-modal-footer">
                    <span class="prefs-saved-indicator" id="prefsSavedIndicator">
                        <i class="fas fa-check"></i> Guardado
                    </span>
                    <button class="prefs-btn prefs-btn-secondary" id="cancelPrefsBtn">Cancelar</button>
                    <button class="prefs-btn prefs-btn-primary" id="savePrefsBtn">
                        <i class="fas fa-save"></i> Guardar
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        
        // Close on overlay click
        overlay.addEventListener("click", (e) => {
            if (e.target === overlay) this.closePreferences();
        });
    }

    attachEventListeners() {
        const tabs = document.querySelectorAll("#notificationPanel .notification-tab");
        tabs.forEach(tab => {
            tab.addEventListener("click", (e) => {
                const btn = e.target.closest(".notification-tab");
                if (!btn) return;
                tabs.forEach(t => t.classList.remove("active"));
                btn.classList.add("active");
                this.currentFilter = btn.dataset.filter;
                this.renderNotifications();
            });
        });

        const closeBtn = document.querySelector(".close-notification-panel");
        if (closeBtn) closeBtn.addEventListener("click", () => {
            const panel = document.getElementById("notificationPanel");
            if (panel) panel.classList.remove("active");
            this._hideBackdrop();
        });

        const refreshBtn = document.querySelector(".refresh-notifications-btn");
        if (refreshBtn) {
            refreshBtn.addEventListener("click", async () => {
                refreshBtn.classList.add("spinning");
                await this.loadNotificationsFromAPI();
                refreshBtn.classList.remove("spinning");
            });
        }

        const markAllBtn = document.querySelector(".mark-all-read-btn");
        if (markAllBtn) markAllBtn.addEventListener("click", () => this.markAllAsRead());

        // Panel click-outside handled by backdrop overlay (H5)

        // Load More button
        const loadMoreBtn = document.getElementById("ncLoadMoreBtn");
        if (loadMoreBtn) loadMoreBtn.addEventListener("click", () => this.loadMore());

        // Preferences buttons
        const openPrefsBtn = document.getElementById("openPrefsBtn");
        if (openPrefsBtn) openPrefsBtn.addEventListener("click", () => this.openPreferences());

        const closePrefsBtn = document.getElementById("closePrefsBtn");
        if (closePrefsBtn) closePrefsBtn.addEventListener("click", () => this.closePreferences());

        const cancelPrefsBtn = document.getElementById("cancelPrefsBtn");
        if (cancelPrefsBtn) cancelPrefsBtn.addEventListener("click", () => this.closePreferences());

        const savePrefsBtn = document.getElementById("savePrefsBtn");
        if (savePrefsBtn) savePrefsBtn.addEventListener("click", () => this.savePreferences());
    }

    renderNotifications() {
        const list = document.getElementById("notificationList");
        const panel = document.getElementById("notificationPanel");
        // The history page shows the same list, so a closed panel would only cost time there
        if (list && (!this.historyPage || panel.classList.contains("active"))) this._renderPanel(list);
        document.dispatchEvent(new CustomEvent("notificationsUpdated")); // notificaciones.html
    }

    _renderPanel(list) {
        const filtered = this.currentFilter === "all"
            ? this.notifications
            : this.notifications.filter(n => n.type === this.currentFilter);

        // Show/hide Load More button
        const loadMoreBtn = document.getElementById("ncLoadMoreBtn");
        if (loadMoreBtn) {
            loadMoreBtn.style.display = this.loadedAll ? 'none' : 'block';
        }

        this.renderList(list, filtered);
    }

    // Renders notifications into any container: the panel or notificaciones.html
    renderList(container, notifications, emptyHtml) {
        if (!container._ncBound) {
            container._ncBound = true;
            container.addEventListener("click", (e) => this._onListClick(e));
        }

        if (notifications.length === 0) {
            container.innerHTML = emptyHtml || `
                <div class="notification-empty">
                    <div class="notification-empty-icon">🔔</div>
                    <p class="notification-empty-text">No hay notificaciones</p>
                    <p class="notification-empty-subtext">Cuando recibas notificaciones, aparecerán aquí</p>
                </div>
            `;
            return;
        }

        // Rendering replaces the elements, so the keyboard focus is set again
        const focused = container.contains(document.activeElement) ? document.activeElement : null;
        const focusKey = focused && focused.dataset.action
            ? [focused.dataset.action, (focused.closest("[data-id]") || focused).dataset.id].join("|") : null;

        container.innerHTML = this.groupNotifications(notifications)
            .map(entry => entry.members.length > 1 ? this._groupHtml(entry) : this._itemHtml(entry.members[0]))
            .join("");

        if (focusKey) {
            const idOf = el => (el.closest("[data-id]") || el).dataset.id;
            const target = Array.from(container.querySelectorAll("[data-action]"))
                .find(el => [el.dataset.action, idOf(el)].join("|") === focusKey)
                // The button is gone (cancelled, answered): stay on the same notification
                || Array.from(container.querySelectorAll('.nc-action-btn:not([data-action="nc-group-toggle"]), .nc-action-result'))
                    .find(el => focusKey.endsWith("|" + idOf(el)));
            if (target) target.focus({ preventScroll: true });
        }
    }

    _itemHtml(notification) {
        const navUrl = this.getNavigationUrl(notification);
        const id = this.escapeHtml(String(notification.id));
        const context = this.escapeHtml(this.getContextLine(notification));
        const classes = [
            "notification-item",
            !notification.read ? "unread" : "",
            navUrl ? "clickable" : "",
            notification.urgent ? "urgent" : "",
            "type-" + notification.type
        ].filter(Boolean).join(" ");

        return `
            <div class="${this.escapeHtml(classes)}" data-id="${id}" data-nav="${this.escapeHtml(navUrl || '')}" data-type="${this.escapeHtml(notification.type)}">
                <div class="notification-icon">${this.escapeHtml(notification.icon)}</div>
                <div class="notification-content">
                    <h4 class="notification-title">${this.escapeHtml(notification.title)}</h4>
                    <p class="notification-message">${this.escapeHtml(notification.message)}</p>
                    ${context ? `<span class="notification-context">${context}</span>` : ""}
                    <span class="notification-time">${this.getTimeAgo(notification.time)}</span>
                </div>
                ${!notification.read ? `<button class="notification-mark-read" data-action="nc-read" title="Marcar leido" aria-label="Marcar leido">✓</button>` : ""}
                <button class="notification-delete" data-action="nc-delete" title="Eliminar" aria-label="Eliminar">×</button>
                ${this._actionsHtml(notification)}
            </div>
        `;
    }

    _groupHtml(entry) {
        const newest = entry.members[0];
        const meta = this.groupMeta[entry.id];
        const total = entry.members.length + (entry.open ? "+" : "");
        const context = this.escapeHtml(this.getContextLine(newest));
        const classes = [
            "notification-item notification-group",
            entry.members.some(n => !n.read) ? "unread" : "",
            entry.members.some(n => !n.read && n.urgent) ? "urgent" : "",
            "type-" + newest.type
        ].filter(Boolean).join(" ");

        let members = "";
        if (meta) {
            const hidden = entry.members.length - meta.shown;
            const loading = this._groupLoading.has(entry.id);
            members = `
                <div class="notification-group-members">
                    ${entry.members.slice(0, meta.shown).map(n => this._itemHtml(n)).join("")}
                    ${hidden > 0 || entry.open ? `
                        <button class="nc-load-more-btn" data-action="nc-group-more" ${loading ? "disabled" : ""}>
                            ${loading ? "Cargando..." : "Ver " + (entry.open ? this.groupPageSize : Math.min(this.groupPageSize, hidden)) + " más" + (entry.open ? "" : " (quedan " + hidden + ")")}
                        </button>` : ""}
                </div>`;
        }

        return `
            <div class="notification-group-wrap" data-group="${this.escapeHtml(entry.id)}" data-id="${this.escapeHtml(String(newest.id))}">
                <div class="${this.escapeHtml(classes)}" data-id="${this.escapeHtml(String(newest.id))}" data-type="${this.escapeHtml(newest.type)}">
                    <div class="notification-icon">${this.escapeHtml(newest.icon)}</div>
                    <div class="notification-content">
                        <h4 class="notification-title">${this.escapeHtml(this.getGroupTitle(entry))}</h4>
                        ${entry.info.actorId ? "" : `<p class="notification-message">${this.escapeHtml(newest.message)}</p>`}
                        ${context ? `<span class="notification-context">${context}</span>` : ""}
                        <span class="notification-time">${this.getTimeAgo(newest.time)}</span>
                    </div>
                    ${entry.members.some(n => !n.read) ? `<button class="notification-mark-read" data-action="nc-group-read" title="Marcar todas leídas" aria-label="Marcar todas leídas">✓</button>` : ""}
                    <div class="notification-actions">
                        ${newest.originalType === "payment_due" ? `<button class="nc-action-btn primary" data-action="nc-pay">Pagar</button>` : ""}
                        <button class="nc-action-btn" data-action="nc-group-toggle" aria-expanded="${meta ? "true" : "false"}">${meta ? "Ocultar" : "Ver las " + total}</button>
                    </div>
                </div>
                ${members}
            </div>
        `;
    }

    // One listener per list. Stops here, so page-level data-action handlers
    // (home-dashboard, groups-system) never see these clicks.
    _onListClick(e) {
        const item = e.target.closest("[data-id]");
        if (!item) return;
        e.stopPropagation();
        const id = item.dataset.id;
        const button = e.target.closest("[data-action]");
        const group = e.target.closest("[data-group]");

        switch (button ? button.dataset.action : "") {
            case "nc-read": this.markAsRead(id); return;
            case "nc-delete": this.deleteNotification(id); return;
            case "nc-group-read": this.markGroupAsRead(id); return;
            case "nc-group-more": this.showMoreInGroup(group.dataset.group, id); return;
            case "nc-accept":
            case "nc-cancel":
            case "nc-decline":
            case "nc-pay":
            case "nc-view": this.runInlineAction(id, button.dataset.action); return;
        }
        if (item.classList.contains("notification-group")) {
            this.toggleGroup(group.dataset.group);
            return;
        }
        if (!item.classList.contains("notification-item")) return; // gap between members

        this.markAsRead(id);
        if (item.dataset.nav) window.location.href = item.dataset.nav;
    }

    getTimeAgo(dateString) {
        const date = new Date(dateString);
        const seconds = Math.floor((new Date() - date) / 1000);
        if (seconds < 60) return "Ahora mismo";
        if (seconds < 3600) return "Hace " + Math.floor(seconds / 60) + " min";
        if (seconds < 86400) return "Hace " + Math.floor(seconds / 3600) + " h";
        if (seconds < 604800) return "Hace " + Math.floor(seconds / 86400) + " d";
        return date.toLocaleDateString("es-HN");
    }

    // v4.25.7: Build context subtitle from notification data
    getContextLine(notification) {
        const d = notification.data || {};
        const type = notification.originalType || notification.type || '';
        const parts = [];

        // Group name
        if (d.group_name) parts.push(d.group_name);

        // Cycle info
        if (d.cycle_number) parts.push('Ciclo ' + d.cycle_number);

        // Amount
        if (d.amount && typeof d.amount === 'number') {
            parts.push('L. ' + d.amount.toLocaleString('es-HN'));
        } else if (d.amount_owed && typeof d.amount_owed === 'number') {
            parts.push('Deuda: L. ' + d.amount_owed.toLocaleString('es-HN'));
        }

        // Days late
        if (d.days_late && d.days_late > 0 && type.includes('late')) {
            parts.push(d.days_late + ' dia' + (d.days_late !== 1 ? 's' : '') + ' de atraso');
        }

        // Turn info
        if (d.turn) parts.push('Turno #' + d.turn + (d.total ? '/' + d.total : ''));

        // Loan deduction
        if (d.loan_deduction && d.loan_deduction > 0) {
            parts.push('Descuento prestamo: L. ' + d.loan_deduction.toLocaleString('es-HN'));
        }

        return parts.length > 0 ? parts.join(' · ') : '';
    }

    // v4.16.12: Update unread counts per tab
    _updateTabCounts() {
        const unread = this.notifications.filter(n => !n.read);
        const counts = { all: this.unreadCount, transactions: 0, tandas: 0, social: 0, store: 0, moderation: 0, system: 0 };
        unread.forEach(n => { if (counts[n.type] !== undefined) counts[n.type]++; });
        ['all', 'transactions', 'tandas', 'social', 'store', 'moderation', 'system'].forEach(k => {
            document.querySelectorAll('[data-nc-count="' + k + '"]').forEach(el => {
                el.textContent = counts[k] > 0 ? counts[k] : '';
                el.style.display = counts[k] > 0 ? 'inline' : 'none';
            });
        });
    }

    // v4.16.12: Sync status accuracy (M7)
    _updateSyncStatus(online) {
        this.online = online;
        const el = document.querySelector('.notification-sync-status');
        if (el) {
            if (online) {
                el.innerHTML = '<i class="fas fa-check-circle" style="color:#10b981"></i> Sincronizado';
            } else {
                el.innerHTML = '<i class="fas fa-exclamation-triangle" style="color:#f59e0b"></i> Sin conexion (datos locales)';
            }
        }
    }

    // v4.16.12: Load more (H1 pagination)
    async loadMore() {
        if (this.loadedAll) return;
        const btn = document.getElementById('ncLoadMoreBtn');
        if (btn) { btn.disabled = true; btn.textContent = 'Cargando...'; }
        await this.loadNotificationsFromAPI(true);
        if (btn) { btn.disabled = false; btn.textContent = 'Cargar anteriores'; }
    }

    // v4.16.12: Open panel (was called but undefined)
    openPanel() {
        const panel = document.getElementById("notificationPanel");
        if (panel && !panel.classList.contains("active")) {
            panel.classList.add("active");
            if (this.historyPage) this.renderNotifications();
            this.loadNotificationsFromAPI();
            this._showBackdrop();
        }
    }

    // v4.16.12: Play subtle notification sound (reuses AudioContext)
    playNotificationSound() {
        try {
            if (!this._audioCtx) {
                this._audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            }
            const ctx = this._audioCtx;
            if (ctx.state === 'suspended') ctx.resume();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.frequency.value = 880;
            osc.type = 'sine';
            gain.gain.setValueAtTime(0.08, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3);
            osc.start(ctx.currentTime);
            osc.stop(ctx.currentTime + 0.3);
        } catch (_) {}
    }

    toggle() {
        const panel = document.getElementById("notificationPanel");
        if (panel) {
            const isOpening = !panel.classList.contains("active");
            panel.classList.toggle("active");
            if (isOpening) {
                if (this.historyPage) this.renderNotifications();
                this.loadNotificationsFromAPI();
                this._showBackdrop();
            } else {
                this._hideBackdrop();
            }
        }
    }

    _showBackdrop() {
        if (document.getElementById("ncBackdrop")) return;
        const bd = document.createElement("div");
        bd.id = "ncBackdrop";
        bd.className = "nc-backdrop";
        bd.addEventListener("click", () => this.toggle());
        document.body.appendChild(bd);
        requestAnimationFrame(() => bd.classList.add("active"));
    }

    _hideBackdrop() {
        const bd = document.getElementById("ncBackdrop");
        if (bd) {
            bd.classList.remove("active");
            setTimeout(() => bd.remove(), 300);
        }
    }

    async markAsRead(notificationId) {
        const notification = this.notifications.find(n => String(n.id) === String(notificationId));
        if (!notification || notification.read) return;

        await this._saveRead([String(notification.id)]);
    }

    // Marks every member of the group, also those that are not loaded yet
    async markGroupAsRead(notificationId) {
        await this._markMembersAsRead(notificationId);
        const group = this._findGroup(notificationId);
        if (!group || !group.open) return;
        await this._loadGroupMembers(notificationId, Infinity);
        await this._markMembersAsRead(notificationId);
    }

    async _markMembersAsRead(notificationId) {
        const group = this._findGroup(notificationId);
        const unread = group ? group.members.filter(n => !n.read) : [];
        if (unread.length > 0) await this._saveRead(unread.map(n => String(n.id)));
    }

    // Read at once; what the server did not save goes back to unread
    async _saveRead(ids) {
        const startedAt = Date.now();
        this._setRead(ids, true);
        const failed = await this._postRead(ids);
        if (failed.length === 0) return;
        // Chromium reports a request as failed when the page is left, although keepalive
        // delivers it. So wait a moment: a page that is gone does not get past this line.
        await new Promise(resolve => setTimeout(resolve, 300));
        if (this._leftAt >= startedAt) return; // left and restored: pageshow loads the list
        this._setRead(failed, false);
        this._settleWrites(failed);
        this.showToast({
            type: "error",
            message: failed.length === 1
                ? "No se pudo marcar como leída. Intenta de nuevo."
                : "No se pudieron marcar " + failed.length + " notificaciones"
        });
    }

    // Local state only. The write stays open until _settleWrites().
    _setRead(ids, read) {
        this.notifications.forEach(n => { if (ids.includes(String(n.id))) n.read = read; });
        ids.forEach(id => this._recentWrites.set(id, { read: read, doneAt: Infinity }));
        this.updateUnreadCount();
        this.renderNotifications();
        this.saveToLocalStorage();
        this._broadcast(read ? "read" : "unread", ids);
    }

    _settleWrites(ids) {
        ids.forEach(id => {
            const write = this._recentWrites.get(id);
            if (write) write.doneAt = Date.now();
        });
    }

    // There is no bulk endpoint: one request per id, five at a time. Returns the failed ids.
    async _postRead(ids) {
        const queue = ids.slice();
        const failed = [];
        const worker = async () => {
            while (queue.length > 0) {
                const id = queue.shift();
                // keepalive: a tap on the notification leaves the page at the same time
                const answer = await this._callApi("POST", "/api/notifications/read/" + encodeURIComponent(id), {}, true);
                if (!answer.ok) failed.push(id);
            }
        };
        await Promise.all(Array.from({ length: Math.min(5, ids.length) }, worker));
        this._settleWrites(ids);
        return failed;
    }

    // Other tabs hear about "all read" and "deleted" once the server has saved it,
    // so there is nothing to take back there
    async markAllAsRead() {
        if (this._markingAllRead) return;
        if (this.unreadCount === 0) return;
        this._markingAllRead = true;

        const unread = new Set(this.notifications.filter(n => !n.read).map(n => n.id));
        const outside = this._unreadOutside;
        this.notifications.forEach(n => n.read = true);
        this._readAllDoneAt = Infinity;
        this._setUnreadTotal(0);
        this.renderNotifications();
        this.saveToLocalStorage();

        const answer = await this._callApi("POST", "/api/notifications/read-all", {});
        this._markingAllRead = false;
        if (answer.ok) {
            this._readAllDoneAt = Date.now();
            this._broadcast("read-all");
            return;
        }

        this._readAllDoneAt = 0;
        this.notifications.forEach(n => { if (unread.has(n.id)) n.read = false; });
        this._unreadOutside = outside;
        this.updateUnreadCount();
        this.renderNotifications();
        this.saveToLocalStorage();
        this.showToast({ type: "error", message: "No se pudieron marcar todas como leídas. Intenta de nuevo." });
    }

    async deleteNotification(notificationId) {
        const id = String(notificationId);
        const removed = this.notifications.find(n => String(n.id) === id);
        this.notifications = this.notifications.filter(n => String(n.id) !== id);
        this._recentWrites.set(id, { deleted: true, doneAt: Infinity });
        this.updateUnreadCount();
        this.renderNotifications();
        this.saveToLocalStorage();

        const answer = await this._callApi("DELETE", "/api/notifications/" + encodeURIComponent(id));
        if (answer.ok || answer.status === 404) { // 404: deleted before
            this._settleWrites([id]);
            this._broadcast("delete", [id]);
            return;
        }

        this._recentWrites.delete(id);
        if (removed) {
            // Back to its place; the list is newest first
            const older = this.notifications.findIndex(n => new Date(n.time) < new Date(removed.time));
            this.notifications.splice(older === -1 ? this.notifications.length : older, 0, removed);
        }
        this.updateUnreadCount();
        this.renderNotifications();
        this.saveToLocalStorage();
        this.showToast({ type: "error", message: "No se pudo eliminar. Intenta de nuevo." });
    }

    updateUnreadCount() {
        this.unreadCount = this.notifications.filter(n => !n.read).length + this._unreadOutside;
        this.updateBadge();
        this._updateTabCounts();
    }

    updateBadge() {
        // #requests-badge (web3-dashboard) shares the class but counts something else
        const badges = document.querySelectorAll("#notifBadge, #notificationCount, .notification-dot, "
            + ".notification-badge:not(#requests-badge), .nc-unread-count");
        badges.forEach(badge => {
            badge.textContent = this.unreadCount > 99 ? "99+" : this.unreadCount;
            badge.style.display = this.unreadCount > 0 ? "flex" : "none";
            if (this.unreadCount >= 5) {
                badge.classList.add("urgent");
            } else {
                badge.classList.remove("urgent");
            }
        });
        this._updateTitle();
    }

    // "(3) Inicio - La Tanda". Only takes off the prefix that was set here.
    _updateTitle() {
        let title = document.title;
        if (this._titlePrefix && title.startsWith(this._titlePrefix)) title = title.slice(this._titlePrefix.length);
        this._titlePrefix = this.unreadCount > 0 ? "(" + (this.unreadCount > 99 ? "99+" : this.unreadCount) + ") " : "";
        if (document.title !== this._titlePrefix + title) document.title = this._titlePrefix + title;
    }

    async refresh() {
        return await this.loadNotificationsFromAPI();
    }

    // ===== PREFERENCES MODAL =====

    async openPreferences() {
        const overlay = document.getElementById("notificationPrefsOverlay");
        if (overlay) {
            overlay.classList.add("active");
            await this.loadPreferences();
        }
    }

    closePreferences() {
        const overlay = document.getElementById("notificationPrefsOverlay");
        if (overlay) {
            overlay.classList.remove("active");
        }
    }

    async loadPreferences() {
        const body = document.getElementById("prefsModalBody");
        if (!body) return;

        body.innerHTML = `<div class="prefs-loading"><i class="fas fa-spinner fa-spin"></i> Cargando preferencias...</div>`;

        try {
            const response = await fetch(this.apiBase + "/api/notifications/preferences", {
                method: "GET",
                headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" })
            });

            if (!response.ok) throw new Error("Error loading preferences");

            const result = await response.json();
            this.preferences = result.data || result;
            this.renderPreferencesForm();
        } catch (error) {
            body.innerHTML = `
                <div class="prefs-loading" style="color: #ef4444;">
                    <i class="fas fa-exclamation-circle"></i>
                    <p>Error al cargar preferencias</p>
                    <button class="prefs-btn prefs-btn-secondary nc-retry-btn">Reintentar</button>
                </div>
            `;
            // v4.25.7: Wire retry button via addEventListener (no inline onclick)
            setTimeout(() => {
                const retryBtn = document.querySelector(".nc-retry-btn");
                if (retryBtn) retryBtn.addEventListener("click", () => this.loadPreferences());
            }, 0);
        }
    }

    renderPreferencesForm() {
        const body = document.getElementById("prefsModalBody");
        if (!body || !this.preferences) return;

        const p = this.preferences;
        
        body.innerHTML = `
            <div class="prefs-section">
                <div class="prefs-section-title">
                    <i class="fas fa-bell"></i> Tipos de Notificaciones
                </div>
                <div style="font-size:0.78rem;color:#94a3b8;margin:-8px 0 12px;padding:0 4px;line-height:1.4;">
                    Estos controles afectan notificaciones push y email. Las notificaciones dentro de la app siempre se muestran.
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">💰</span> Recordatorios de Pago</div>
                        <div class="prefs-item-desc">Recibe avisos cuando se acerque tu fecha de pago</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_payment_reminders" ${p.payment_reminders ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">👥</span> Actualizaciones de Grupos</div>
                        <div class="prefs-item-desc">Cambios en tus grupos y tandas activas</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_group_updates" ${p.group_updates ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">🎉</span> Actividad de Miembros</div>
                        <div class="prefs-item-desc">Cuando alguien se une o sale de tus grupos</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_member_activity" ${p.member_activity ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">📢</span> Marketing y Promociones</div>
                        <div class="prefs-item-desc">Ofertas especiales y novedades de La Tanda</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_marketing" ${p.marketing ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
            </div>
            
            <div class="prefs-section">
                <div class="prefs-section-title">
                    <i class="fas fa-paper-plane"></i> Canales de Notificación
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">📧</span> Notificaciones por Email</div>
                        <div class="prefs-item-desc">Recibe notificaciones importantes en tu correo</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_email_enabled" ${p.email_enabled ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
                
                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">🔔</span> Notificaciones Push</div>
                        <div class="prefs-item-desc">Alertas en tu dispositivo aunque no estés en la app</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_push_enabled" ${p.push_enabled ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
            </div>

            <div class="prefs-section">
                <div class="prefs-section-title">
                    <i class="fas fa-moon"></i> Horario Silencioso
                </div>

                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">🌙</span> Activar horario silencioso</div>
                        <div class="prefs-item-desc">Las notificaciones no urgentes se enviarán al finalizar el horario</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_quiet_hours_enabled" ${p.quiet_hours_enabled ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>

                <div class="prefs-quiet-hours-range" id="quietHoursRange" style="display:${p.quiet_hours_enabled ? 'flex' : 'none'}">
                    <div class="prefs-time-select">
                        <label for="pref_quiet_hours_start">Desde:</label>
                        <select id="pref_quiet_hours_start">${this._buildHourOptions(p.quiet_hours_start != null ? p.quiet_hours_start : 22)}</select>
                    </div>
                    <div class="prefs-time-select">
                        <label for="pref_quiet_hours_end">Hasta:</label>
                        <select id="pref_quiet_hours_end">${this._buildHourOptions(p.quiet_hours_end != null ? p.quiet_hours_end : 7)}</select>
                    </div>
                </div>
            </div>

            <div class="prefs-section">
                <div class="prefs-section-title">
                    <i class="fas fa-newspaper"></i> Resumen Diario
                </div>

                <div class="prefs-item">
                    <div class="prefs-item-info">
                        <div class="prefs-item-label"><span class="prefs-icon">📋</span> Recibir resumen diario</div>
                        <div class="prefs-item-desc">Recibe un resumen de notificaciones no urgentes cada mañana a las 7:00 AM</div>
                    </div>
                    <label class="prefs-toggle">
                        <input type="checkbox" id="pref_digest_enabled" ${p.digest_enabled ? "checked" : ""}>
                        <span class="prefs-toggle-slider"></span>
                    </label>
                </div>
            </div>
        `;

        // Wire quiet hours toggle visibility
        this._wireQuietHoursToggle();
    }

    _wireQuietHoursToggle() {
        const toggle = document.getElementById("pref_quiet_hours_enabled");
        const range = document.getElementById("quietHoursRange");
        if (toggle && range) {
            toggle.addEventListener("change", () => {
                range.style.display = toggle.checked ? "flex" : "none";
            });
        }
    }

    _buildHourOptions(selected) {
        const labels = [];
        for (let h = 0; h < 24; h++) {
            const ampm = h === 0 ? '12:00 AM' : h < 12 ? h + ':00 AM' : h === 12 ? '12:00 PM' : (h - 12) + ':00 PM';
            labels.push('<option value="' + h + '"' + (h === selected ? ' selected' : '') + '>' + ampm + '</option>');
        }
        return labels.join('');
    }

    async savePreferences() {
        const saveBtn = document.getElementById("savePrefsBtn");
        const indicator = document.getElementById("prefsSavedIndicator");
        
        if (saveBtn) {
            saveBtn.disabled = true;
            saveBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> Guardando...`;
        }

        const newPrefs = {
            payment_reminders: document.getElementById("pref_payment_reminders")?.checked ?? true,
            group_updates: document.getElementById("pref_group_updates")?.checked ?? true,
            member_activity: document.getElementById("pref_member_activity")?.checked ?? true,
            marketing: document.getElementById("pref_marketing")?.checked ?? false,
            email_enabled: document.getElementById("pref_email_enabled")?.checked ?? true,
            push_enabled: document.getElementById("pref_push_enabled")?.checked ?? true,
            quiet_hours_enabled: document.getElementById("pref_quiet_hours_enabled")?.checked ?? false,
            quiet_hours_start: parseInt(document.getElementById("pref_quiet_hours_start")?.value ?? "22", 10),
            quiet_hours_end: parseInt(document.getElementById("pref_quiet_hours_end")?.value ?? "7", 10),
            digest_enabled: document.getElementById("pref_digest_enabled")?.checked ?? false,
            digest_frequency: document.getElementById("pref_digest_enabled")?.checked ? 'daily' : 'off'
        };

        try {
            const response = await fetch(this.apiBase + "/api/notifications/preferences", {
                method: "PUT",
                headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                body: JSON.stringify(newPrefs)
            });

            if (!response.ok) throw new Error("Error saving preferences");

            const result = await response.json();
            this.preferences = result.data?.preferences || result.preferences || newPrefs;

            // Show success
            if (indicator) {
                indicator.classList.add("show");
                setTimeout(() => indicator.classList.remove("show"), 2000);
            }

            this.showToast({ type: "success", message: t("messages.prefs_saved", {defaultValue:"Preferencias guardadas correctamente"}) });

            // Handle push toggle side effects
            if (newPrefs.push_enabled) {
                this.subscribeToPush();
            } else {
                this.unsubscribeFromPush();
            }

            // Close modal after short delay
            setTimeout(() => this.closePreferences(), 1500);

        } catch (error) {
            this.showToast({ type: "error", title: "Error", message: t("messages.prefs_save_error", {defaultValue:"No se pudieron guardar las preferencias"}) });
        } finally {
            if (saveBtn) {
                saveBtn.disabled = false;
                saveBtn.innerHTML = `<i class="fas fa-save"></i> Guardar`;
            }
        }
    }

    // ===== FIREBASE CLOUD MESSAGING =====

    async initFirebase() {
        if (!window._LT_FIREBASE_CONFIG) return;
        try {
            // Dynamically load Firebase compat SDK if not already present
            if (typeof firebase === 'undefined') {
                await this._loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
                await this._loadScript('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');
            }
            if (typeof firebase === 'undefined' || !firebase.messaging) return;
            if (!firebase.apps.length) {
                firebase.initializeApp(window._LT_FIREBASE_CONFIG);
            }
            this.fcmMessaging = firebase.messaging();
            this.fcmSupported = true;
            // Send config to service worker for background message handling
            if (navigator.serviceWorker && navigator.serviceWorker.controller) {
                navigator.serviceWorker.controller.postMessage({
                    type: 'FIREBASE_CONFIG',
                    config: window._LT_FIREBASE_CONFIG
                });
            }
        } catch (e) {
            // Firebase not available — VAPID-only mode
        }
    }

    _loadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector('script[src="' + src + '"]')) { resolve(); return; }
            var s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = resolve; // Don't block on CDN failure
            document.head.appendChild(s);
        });
    }

    // ===== WEB PUSH SUBSCRIPTION =====

    async initPushSubscription() {
        // iOS Safari only has PushManager in web apps added to the home screen
        // (iOS 16.4+), so a normal Safari tab stops here and never sees the banner.
        if (!("Notification" in window) || !("PushManager" in window)) return;
        if (Notification.permission === "denied") return;

        // If already granted, silently subscribe, unless push is turned off
        if (Notification.permission === "granted") {
            if (await this.isPushEnabled()) this.subscribeToPush();
            return;
        }

        // #87: max 3 prompts, and 7 days after every dismiss or deny
        const promptCount = parseInt(localStorage.getItem("push_prompt_count") || "0", 10) || 0;
        if (promptCount >= this.pushMaxPrompts) return;

        const dismissed = parseInt(localStorage.getItem("push_banner_dismissed") || "0", 10) || 0;
        if (dismissed && Date.now() - dismissed < this.pushCooldownMs) return;

        this.startPushActivityGate();
    }

    // #87: Reads push_enabled from the user's notification preferences.
    // A failed request counts as "off", so the banner never shows against a
    // setting we could not read. A missing field counts as "on", the same
    // default savePreferences() uses.
    async isPushEnabled() {
        let prefs = this.preferences;
        if (!prefs) {
            try {
                const response = await fetch(this.apiBase + "/api/notifications/preferences", {
                    method: "GET",
                    headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" })
                });
                if (!response.ok) return false;
                const result = await response.json();
                prefs = result.data || result;
            } catch (e) {
                return false;
            }
        }
        if (!prefs || prefs.push_enabled === undefined || prefs.push_enabled === null) return true;
        return Boolean(prefs.push_enabled);
    }

    // #87: Shows the banner after 30 seconds of active use. A second counts
    // only while the tab is visible and the user tapped, clicked, scrolled or
    // typed within the last pushIdleMs. Scrolling is detected through the input
    // that causes it (touchmove for swipes, wheel, keydown), not
    // the "scroll" event: after a reload home-dashboard fires dozens of scroll
    // events on its own (scroll restoration, content loading in), with no user
    // input at all. The count is kept in sessionStorage,
    // so it carries over page changes within one visit. Once it reaches 30 the
    // gate does not run again in that session, so an ignored banner does not
    // follow the user from page to page.
    startPushActivityGate() {
        if (this._pushGate) return;

        let active = 0;
        try {
            active = parseInt(sessionStorage.getItem("push_active_seconds") || "0", 10) || 0;
        } catch (e) {}
        if (active >= this.pushActiveSecondsRequired) return;

        const gate = {
            events: ["pointerdown", "touchmove", "wheel", "keydown"],
            lastActivity: 0,
            timer: null,
            onActivity: null
        };

        const tick = () => {
            const idle = Date.now() - gate.lastActivity > this.pushIdleMs;
            if (document.visibilityState !== "visible" || idle) {
                // Pause until the next interaction restarts the timer
                clearInterval(gate.timer);
                gate.timer = null;
                return;
            }
            active += 1;
            try {
                sessionStorage.setItem("push_active_seconds", String(active));
            } catch (e) {}
            if (active >= this.pushActiveSecondsRequired) {
                this.stopPushActivityGate();
                this.maybeShowPushBanner();
            }
        };

        gate.onActivity = () => {
            gate.lastActivity = Date.now();
            if (!gate.timer) gate.timer = setInterval(tick, 1000);
        };

        // Capture phase, so input inside any container counts, even if a handler
        // stops propagation
        gate.events.forEach(type => {
            document.addEventListener(type, gate.onActivity, { capture: true, passive: true });
        });
        this._pushGate = gate;
    }

    stopPushActivityGate() {
        const gate = this._pushGate;
        if (!gate) return;
        gate.events.forEach(type => {
            document.removeEventListener(type, gate.onActivity, { capture: true });
        });
        clearInterval(gate.timer);
        this._pushGate = null;
    }

    async maybeShowPushBanner() {
        if (Notification.permission !== "default") return;
        if (!(await this.isPushEnabled())) return;
        this.showPushBanner();
    }

    // #87: Dismissing the banner and denying or closing the browser prompt
    // are treated the same: one more prompt used, then a 7-day wait.
    recordPushPromptDeclined() {
        const count = parseInt(localStorage.getItem("push_prompt_count") || "0", 10) || 0;
        localStorage.setItem("push_prompt_count", String(count + 1));
        localStorage.setItem("push_banner_dismissed", String(Date.now()));
    }

    showPushBanner() {
        if (document.getElementById("pushBanner")) return;
        if (Notification.permission !== "default") return;

        // Inject CSS if not already present
        if (!document.getElementById("pushBannerStyles")) {
            const style = document.createElement("style");
            style.id = "pushBannerStyles";
            style.textContent = `
                .push-permission-banner {
                    position: fixed; bottom: 80px; left: 50%; transform: translateX(-50%);
                    z-index: 9998; background: rgba(20, 25, 35, 0.95);
                    border: 1px solid rgba(0, 255, 255, 0.3); border-radius: 12px;
                    padding: 12px 16px; max-width: 420px; width: calc(100% - 32px);
                    animation: pushSlideUp 0.3s ease;
                }
                .push-banner-content {
                    display: flex; align-items: center; gap: 10px;
                    color: #e0e0e0; font-size: 13px;
                }
                .push-banner-content i.fa-bell { color: #00ffff; font-size: 18px; flex-shrink: 0; }
                .push-banner-content span { flex: 1; min-width: 0; }
                .push-banner-btn {
                    background: linear-gradient(135deg, #00ffff, #0088ff); color: #000;
                    border: none; border-radius: 8px; padding: 6px 14px;
                    font-weight: 600; cursor: pointer; white-space: nowrap; font-size: 12px;
                    flex-shrink: 0; /* #87: on phones the button shrank to 45px and cut "Activar" */
                }
                .push-banner-dismiss {
                    background: none; border: none; color: #666; cursor: pointer;
                    padding: 4px; flex-shrink: 0;
                }
                @keyframes pushSlideUp {
                    from { transform: translateX(-50%) translateY(20px); opacity: 0; }
                    to { transform: translateX(-50%) translateY(0); opacity: 1; }
                }
            `;
            document.head.appendChild(style);
        }

        const banner = document.createElement("div");
        banner.id = "pushBanner";
        banner.className = "push-permission-banner";
        banner.innerHTML = `
            <div class="push-banner-content">
                <i class="fas fa-bell"></i>
                <span>Activa las notificaciones para no perderte pagos y turnos</span>
                <button class="push-banner-btn" id="pushBannerAccept">Activar</button>
                <button class="push-banner-dismiss" id="pushBannerDismiss">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;
        document.body.appendChild(banner);

        document.getElementById("pushBannerAccept").addEventListener("click", async () => {
            banner.remove();
            var permission = await Notification.requestPermission();
            if (permission === "granted") {
                await this.subscribeToPush();
                this.showToast({ type: "success", message: t("messages.push_enabled", {defaultValue:"Notificaciones activadas — te avisaremos de pagos y turnos"}) });
            } else {
                // Denied, or the browser prompt was closed without an answer
                this.recordPushPromptDeclined();
            }
        });
        document.getElementById("pushBannerDismiss").addEventListener("click", () => {
            banner.remove();
            this.recordPushPromptDeclined();
        });
    }

    async subscribeToPush() {
        try {
            var reg = await navigator.serviceWorker.ready;
            var existing = await reg.pushManager.getSubscription();

            // VAPID subscription
            if (!existing) {
                var resp = await fetch(this.apiBase + "/api/push/vapid-key");
                var result = await resp.json();
                var publicKey = result.data ? result.data.publicKey : result.publicKey;
                if (publicKey) {
                    var sub = await reg.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: this.urlBase64ToUint8Array(publicKey)
                    });

                    var p256dh = sub.getKey("p256dh");
                    var auth = sub.getKey("auth");
                    if (p256dh && auth) {
                        await fetch(this.apiBase + "/api/push/subscribe", {
                            method: "POST",
                            headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                            body: JSON.stringify({
                                endpoint: sub.endpoint,
                                keys: {
                                    p256dh: btoa(String.fromCharCode.apply(null, new Uint8Array(p256dh))),
                                    auth: btoa(String.fromCharCode.apply(null, new Uint8Array(auth)))
                                }
                            })
                        });
                    }
                }
            }

            // FCM registration (alongside VAPID)
            if (this.fcmSupported && this.fcmMessaging) {
                try {
                    var fcmToken = await this.fcmMessaging.getToken({
                        serviceWorkerRegistration: reg
                    });
                    if (fcmToken) {
                        await fetch(this.apiBase + "/api/push/fcm-register", {
                            method: "POST",
                            headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                            body: JSON.stringify({ token: fcmToken, device_type: "web" })
                        });
                    }
                } catch (e) {
                    // FCM token failed — VAPID still works
                }
            }
        } catch (err) {
            // Silent fail — push is optional
        }
    }

    async unsubscribeFromPush() {
        try {
            var reg = await navigator.serviceWorker.ready;
            var sub = await reg.pushManager.getSubscription();
            if (sub) {
                var endpoint = sub.endpoint;
                await sub.unsubscribe();
                await fetch(this.apiBase + "/api/push/unsubscribe", {
                    method: "DELETE",
                    headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                    body: JSON.stringify({ endpoint: endpoint })
                });
            }

            // Also unregister FCM token
            if (this.fcmSupported && this.fcmMessaging) {
                try {
                    var fcmToken = await this.fcmMessaging.getToken();
                    if (fcmToken) {
                        await this.fcmMessaging.deleteToken();
                        await fetch(this.apiBase + "/api/push/fcm-unregister", {
                            method: "DELETE",
                            headers: Object.assign({}, this.getAuthHeaders(), { "Content-Type": "application/json" }),
                            body: JSON.stringify({ token: fcmToken })
                        });
                    }
                } catch (e) {}
            }
        } catch (err) {
            // Silent fail
        }
    }

    urlBase64ToUint8Array(base64String) {
        var padding = "=".repeat((4 - base64String.length % 4) % 4);
        var base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
        var raw = atob(base64);
        var arr = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
        return arr;
    }

    // ===== TOAST SYSTEM =====

    showToast(options) {
        const { type = "info", title = "", message = "", duration = 5000, action = null } = typeof options === "string" ? { message: options } : options;

        const container = document.getElementById("toastContainer");
        if (!container) return;

        const icons = {
            success: "<i class='fas fa-check-circle'></i>",
            error: "<i class='fas fa-exclamation-circle'></i>",
            warning: "<i class='fas fa-exclamation-triangle'></i>",
            info: "<i class='fas fa-info-circle'></i>"
        };

        const toast = document.createElement("div");
        toast.className = "toast " + type;
        toast.innerHTML = `
            <div class="toast-icon">${icons[type] || icons.info}</div>
            <div class="toast-content">
                ${title ? `<div class="toast-title">${this.escapeHtml(title)}</div>` : ""}
                <div class="toast-message">${this.escapeHtml(message)}</div>
                ${action ? `<div class="toast-action"><button class="toast-action-btn">${this.escapeHtml(action.label)}</button></div>` : ""}
            </div>
            <button class="toast-close"><i class="fas fa-times"></i></button>
            <div class="toast-progress" style="animation-duration: ${duration}ms"></div>
        `;

        container.appendChild(toast);

        toast.querySelector(".toast-close").addEventListener("click", () => this.dismissToast(toast));

        if (action && action.onClick) {
            toast.querySelector(".toast-action-btn")?.addEventListener("click", () => {
                action.onClick();
                this.dismissToast(toast);
            });
        }

        if (duration > 0) {
            setTimeout(() => this.dismissToast(toast), duration);
        }

        return toast;
    }

    dismissToast(toast) {
        if (!toast || toast.classList.contains("exiting")) return;
        toast.classList.add("exiting");
        setTimeout(() => toast.remove(), 300);
    }
}

// Initialize
let notificationCenter;
if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
        notificationCenter = new NotificationCenter();
        window.notificationCenter = notificationCenter;
    });
} else {
    notificationCenter = new NotificationCenter();
    window.notificationCenter = notificationCenter;
}

// Global functions
window.showToast = function(options) {
    if (window.notificationCenter) return window.notificationCenter.showToast(options);
};

window.openNotificationPreferences = function() {
    if (window.notificationCenter) window.notificationCenter.openPreferences();
};

// Update badge when header loads
document.addEventListener("headerLoaded", function() {
    if (window.notificationCenter) window.notificationCenter.updateBadge();
});

setTimeout(function() {
    if (window.notificationCenter) window.notificationCenter.updateBadge();
}, 2000);
