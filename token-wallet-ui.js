/* Client integration only. All cash eligibility and amounts must come from the authenticated server. */
(function (publish) {
    if (typeof module === 'object' && module.exports) module.exports = publish();
    else window.createTokenWalletUI = publish();
})(function () {
    const validInt = n => Number.isSafeInteger(n) && n >= 0;
    const fmt = new Intl.NumberFormat('hy-AM', { maximumFractionDigits: 3 });
    return function createWallet(doc, call, newId, onLegacyHistory, applyUser) {
        const id = key => doc.getElementById(key);
        let enabled = false, busy = false, serial = 0, current = null;
        const operation = new Map();
        function render(message = '') {
            for (const key of ['tokenProfile','tokenWithdrawal','tokenHelp','tokenEarlyTerms']) id(key).hidden = !enabled;
            id('legacyWithdrawal').hidden = enabled;
            const show = n => validInt(n) ? fmt.format(n) : '—';
            id('tokenProfileEligible').textContent = show(current?.exchangeableTokens);
            id('tokenWithdrawBalance').textContent = show(current?.tokenBalance);
            id('tokenBalance').textContent = show(current?.tokenBalance);
            id('tokenPayoutAmount').textContent = validInt(current?.milliDram) ? fmt.format(current.milliDram / 1000) + ' ֏' : '—';
            id('tokenExchangeBtn').disabled = busy || !(current?.exchangeableTokens > 0);
            id('tokenPayoutBtn').disabled = busy || current?.canRequest !== true;
            const blocked = {
                minimum: 'Ժետոնների մնացորդը չի հասնում նվազագույն գումարին։',
                manual_taps: 'Ձեռքով խաղի պահանջը դեռ չի կատարվել։',
                destination: 'Վճարման եղանակը դեռ չի հաստատվել։',
            };
            id('tokenWithdrawState').textContent = !current ? 'Տվյալները չեն բեռնվել։ Փորձե՛ք կրկին։' :
                current.pending ? 'Հայտն ընթացքի մեջ է։' :
                current.canRequest ? 'Փորձնական հայտը հասանելի է։ Իրական փոխանցում չի կատարվում։' :
                (blocked[current.blockedReason] || (current.milliDram < 2500000 ? blocked.minimum : 'Ձեռքով խաղի կամ վճարման եղանակի պահանջը դեռ չի հաստատվել։')) + ' Տե՛ս պայմանները։';
            if (message) id('tokenProfileState').textContent = id('tokenActionState').textContent = message;
        }
        function consume(r) {
            if (r?.ok !== true || r.enabled !== true || !validInt(r.exchangeableTokens) ||
                !validInt(r.tokenBalance) || !validInt(r.milliDram) ||
                typeof r.canRequest !== 'boolean' || typeof r.pending !== 'boolean') return null;
            return { ...r, canRequest: r.canRequest && !r.pending && r.tokenBalance > 0 && r.milliDram > 0 };
        }
        async function refresh() {
            if (!enabled || busy) return;
            const n = ++serial;
            current = null;
            render();
            const r = await call('tokenWalletStatus');
            if (n !== serial || !enabled) return;
            current = consume(r);
            render();
        }
        function configure(flag) {
            if (flag === true) enabled = true;
            else if (flag === false) { enabled = false; current = null; ++serial; }
            render();
        }
        async function mutate(action) {
            if (!enabled || busy || !current ||
                (action === 'tokenExchange' ? current.exchangeableTokens <= 0 : !current.canRequest)) return;
            const requestId = operation.get(action) || newId();
            operation.set(action, requestId);
            ++serial;
            busy = true;
            render();
            try {
                const r = await call(action, { requestId });
                const next = consume(r);
                if (next) {
                    operation.delete(action);
                    current = next;
                    if (r.user) applyUser(r.user);
                    render(action === 'tokenExchange' ? 'Փոխանակումը կատարվել է։' : 'Հայտն ընդունվել է։');
                } else {
                    // Keep the same ID if the server did not definitively reject the operation.
                    if (r?.definitive === true) operation.delete(action);
                    current = null;
                    render('Գործողությունը չի հաստատվել։ Թարմացրե՛ք տվյալները։');
                }
            } finally { busy = false; render(); }
        }
        id('tokenExchangeBtn').addEventListener('click', () => mutate('tokenExchange'));
        id('tokenPayoutBtn').addEventListener('click', () => mutate('tokenRequestWithdrawal'));
        id('tokenRefreshBtn').addEventListener('click', refresh);
        function enter(view) {
            if (enabled && (view === 'profile' || view === 'business')) return refresh();
            if (!enabled && view === 'business') return onLegacyHistory();
        }
        configure();
        return { configure, enter };
    };
});
