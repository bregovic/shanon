/**
 * Testování a vývoj: klíčové funkce (oblasti) se stavem, testovací scénáře
 * (FAT u dodavatele, UAT u zákazníka) a požadavky — změny, chyby, úkoly.
 * Obdoba Task recorder / Regression suite + backlogu v Lifecycle Services.
 */
import { Edts, defineEdt, defineEnum, enumEdt, refEdt } from "@/core/edt";
import { defineModule, UserError, type DataApi, type EventContext, type ObjectHandlers, type RecordData } from "@/core/module";
import { defineObject } from "@/core/object";
import { notify } from "@/modules/sys/notify";

export const FeatureStatus = defineEnum({
  id: "QaFeatureStatus",
  label: "@QA:FeatureStatus",
  values: [
    { value: "planned", label: "@QA:Planned", color: "subtle" },
    { value: "development", label: "@QA:Development", color: "warning" },
    { value: "fat", label: "@QA:Fat", color: "brand" },
    { value: "uat", label: "@QA:Uat", color: "important" },
    { value: "live", label: "@QA:Live", color: "success" },
  ],
});

export const TestStage = defineEnum({
  id: "QaStage",
  label: "@QA:Stage",
  values: [
    { value: "fat", label: "@QA:Fat", color: "brand" },
    { value: "uat", label: "@QA:Uat", color: "important" },
  ],
});

export const TestResult = defineEnum({
  id: "QaResult",
  label: "@QA:Result",
  values: [
    { value: "notRun", label: "@QA:NotRun", color: "subtle" },
    { value: "passed", label: "@QA:Passed", color: "success" },
    { value: "failed", label: "@QA:Failed", color: "danger" },
    { value: "blocked", label: "@QA:Blocked", color: "warning" },
  ],
});

export const IssueType = defineEnum({
  id: "QaIssueType",
  label: "@QA:IssueType",
  values: [
    { value: "change", label: "@QA:Change", color: "brand" },
    { value: "bug", label: "@QA:Bug", color: "danger" },
    { value: "task", label: "@QA:Task" },
  ],
});

export const Priority = defineEnum({
  id: "QaPriority",
  label: "@QA:Priority",
  values: [
    { value: "low", label: "@QA:Low", color: "subtle" },
    { value: "medium", label: "@QA:Medium", color: "informative" },
    { value: "high", label: "@QA:High", color: "warning" },
    { value: "critical", label: "@QA:Critical", color: "danger" },
  ],
});

export const IssueStatus = defineEnum({
  id: "QaIssueStatus",
  label: "@QA:IssueStatus",
  values: [
    { value: "new", label: "@QA:New", color: "informative" },
    { value: "analysis", label: "@QA:Analysis" },
    { value: "approvedDev", label: "@QA:ApprovedDev", color: "brand" },
    { value: "development", label: "@QA:Development", color: "warning" },
    { value: "returned", label: "@QA:Returned", color: "danger" },
    { value: "fat", label: "@QA:Fat", color: "brand" },
    { value: "uat", label: "@QA:Uat", color: "important" },
    { value: "approvedRelease", label: "@QA:ApprovedRelease", color: "important" },
    { value: "done", label: "@QA:Done", color: "success" },
    { value: "rejected", label: "@QA:Rejected", color: "subtle" },
  ],
});

/** release: připravuje se → na TESTu → na PRODu */
export const ReleaseStatus = defineEnum({
  id: "QaReleaseStatus",
  label: "@QA:ReleaseStatus",
  values: [
    { value: "planned", label: "@QA:RelPlanned", color: "informative" },
    { value: "test", label: "@QA:RelTest", color: "warning" },
    { value: "prod", label: "@QA:RelProd", color: "success" },
  ],
});

/** operativní požadavek na vývojového agenta (akce superuživatele, i hromadně) */
export const DevRequest = defineEnum({
  id: "QaDevRequest",
  label: "@QA:DevRequest",
  values: [
    { value: "process", label: "@QA:DevProcess", color: "informative" },
    { value: "analyze", label: "@QA:DevAnalyze", color: "informative" },
    { value: "program", label: "@QA:DevProgram", color: "brand" },
    { value: "test", label: "@QA:DevTest", color: "warning" },
    { value: "deploy", label: "@QA:DevDeploy", color: "important" },
  ],
});

/** stav jedné opravy v souhrnném požadavku (kontrolní seznam) */
export const ItemStatus = defineEnum({
  id: "QaItemStatus",
  label: "@QA:ItemStatus",
  values: [
    { value: "todo", label: "@QA:ItemTodo", color: "subtle" },
    { value: "fixed", label: "@QA:ItemFixed", color: "important" },
    { value: "ok", label: "@QA:ItemOk", color: "success" },
    { value: "failing", label: "@QA:ItemFailing", color: "danger" },
  ],
});

const Text = (id: string, label: string, max = 120) => defineEdt({ id, kind: "string", label, maxLength: max, transform: "trim" });

/** Druh změny v deníku vývoje. */
export const ChangeKind = defineEnum({
  id: "QaChangeKind",
  label: "@QA:ChangeKind",
  values: [
    { value: "feature", label: "@QA:KindFeature", color: "brand" },
    { value: "change", label: "@QA:KindChange", color: "informative" },
    { value: "fix", label: "@QA:KindFix", color: "warning" },
  ],
});

/**
 * Deník vývoje: co se nasadilo na PROD a kdy — stručný nadpis, při rozkliknutí popis a použití.
 * Výchozí obsah v docs/qa/4-denik-vyvoje.csv (každé nasazení = řádek), přehled Aktuality /qa/aktuality.
 */
export const changelog = defineObject({
  id: "qa.changelog",
  table: "qa_changelog",
  label: "@QA:ChangelogEntry",
  labelPlural: "@QA:Changelog",
  scope: "tenant",
  fields: {
    releasedAt: { edt: Edts.TransDate, label: "@QA:ReleasedAt", mandatory: true, default: "$today", aliases: ["nasazeno", "datum"] },
    kind: { edt: enumEdt(ChangeKind), mandatory: true, default: "feature" },
    area: { edt: Text("QaChangeArea", "@QA:Area", 60), aliases: ["oblast", "modul"] },
    title: { edt: Edts.Description, label: "@QA:ChangeTitle", mandatory: true },
    body: { edt: Edts.Notes, label: "@QA:ChangeBody", help: "@QA:ChangeBodyHelp", aliases: ["popis"] },
    issueId: { edt: refEdt("qa.issue", "@QA:Issue"), aliases: ["požadavek", "pozadavek", "cr"] },
    commit: { edt: Text("QaCommit", "@QA:Commit", 40), aliases: ["commit", "verze"] },
    published: { edt: Edts.NoYes, label: "@QA:Published", default: true },
  },
  titleField: "title",
  list: ["releasedAt", "kind", "area", "title", "issueId", "commit", "published"],
  form: [
    { label: "@SYS:General", fields: ["releasedAt", "kind", "area", "title", "issueId", "commit", "published"] },
    { label: "@QA:ChangeBody", fields: ["body"] },
  ],
  unique: [["releasedAt", "title"]],
  defaultSort: { field: "releasedAt", dir: "desc" },
});

export const feature = defineObject({
  id: "qa.feature",
  table: "qa_feature",
  label: "@QA:Feature",
  labelPlural: "@QA:Features",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    code: { edt: Edts.Code, mandatory: true },
    name: { edt: Edts.Name, mandatory: true },
    area: { edt: Text("QaArea", "@QA:Area", 60), aliases: ["modul", "module", "oblast"] },
    status: { edt: enumEdt(FeatureStatus), mandatory: true, default: "planned" },
    owner: { edt: Text("QaOwner", "@QA:Owner", 120) },
    description: { edt: Edts.Notes, label: "@QA:DescriptionGroup", aliases: ["popis", "description"] },
  },
  titleField: "code",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["code", "name", "area", "status", "owner"],
  form: [
    { label: "@SYS:General", fields: ["code", "name", "area", "status", "owner"] },
    { label: "@QA:DescriptionGroup", fields: ["description"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
  lines: [
    { object: "qa.scenario", field: "featureId", label: "@QA:Scenarios", owned: false },
    { object: "qa.issue", field: "featureId", label: "@QA:Issues", owned: false },
  ],
});

export const scenario = defineObject({
  id: "qa.scenario",
  table: "qa_scenario",
  label: "@QA:Scenario",
  labelPlural: "@QA:Scenarios",
  scope: "tenant",
  fields: {
    code: { edt: Edts.Code, mandatory: true },
    title: { edt: Edts.Description, label: "@QA:Title", mandatory: true },
    featureId: { edt: refEdt("qa.feature", "@QA:Feature"), mandatory: true },
    stage: { edt: enumEdt(TestStage), mandatory: true, default: "fat" },
    steps: { edt: Edts.Notes, label: "@QA:Steps" },
    expected: { edt: Edts.Notes, label: "@QA:Expected" },
    result: { edt: enumEdt(TestResult), mandatory: true, default: "notRun" },
    testedAt: { edt: Edts.TransDate, label: "@QA:TestedAt" },
    tester: { edt: Text("QaTester", "@QA:Tester", 120) },
    note: { edt: Edts.Notes, label: "@QA:Note" },
  },
  titleField: "code",
  list: ["code", "title", "featureId", "stage", "result", "testedAt", "tester"],
  form: [
    { label: "@SYS:General", fields: ["code", "title", "featureId", "stage"] },
    { label: "@QA:Scenario", fields: ["steps", "expected"] },
    { label: "@QA:Result", fields: ["result", "testedAt", "tester", "note"] },
  ],
  unique: [["code"]],
  defaultSort: { field: "code", dir: "asc" },
});

/** otevřené stavy požadavku (Zpracovat jde ve všech kromě Hotovo a Zamítnuto) */
const OPEN = ["new", "analysis", "approvedDev", "development", "returned", "fat", "uat", "approvedRelease"];

/** vývoj právě nic nevyřizuje (žádný předaný krok) */
const NO_DEV = { field: "devRequest", equals: null };

export const issue = defineObject({
  id: "qa.issue",
  table: "qa_issue",
  label: "@QA:Issue",
  labelPlural: "@QA:Issues",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    issueNum: { edt: Edts.Code, label: "@QA:IssueNum", mandatory: true },
    type: { edt: enumEdt(IssueType), mandatory: true, default: "change" },
    title: { edt: Edts.Description, label: "@QA:Title", mandatory: true },
    featureId: { edt: refEdt("qa.feature", "@QA:Feature") },
    scenarioId: { edt: refEdt("qa.scenario", "@QA:Scenario") },
    /** souhrnný požadavek (např. Deníky – opravy a úpravy), pod který dílčí požadavek patří */
    parentId: { edt: refEdt("qa.issue", "@QA:Parent") },
    priority: { edt: enumEdt(Priority), mandatory: true, default: "medium" },
    status: { edt: enumEdt(IssueStatus), mandatory: true, default: "new" },
    order: { edt: Edts.Int, label: "@QA:Order" },
    /** 1 kritická … 4 nízká — pro řazení podle priority */
    priorityRank: { edt: Edts.Int, label: "@QA:Priority", readOnly: true },
    reportedBy: { edt: Text("QaReporter", "@QA:ReportedBy", 120) },
    assignedTo: { edt: Text("QaAssignee", "@QA:AssignedTo", 120) },
    dueDate: { edt: Edts.TransDate, label: "@QA:DueDate" },
    description: { edt: Edts.Notes, label: "@QA:DescriptionGroup", aliases: ["popis", "description"], pasteImages: true },
    resolution: { edt: Edts.Notes, label: "@QA:Resolution" },
    /** kdy požadavek vznikl (doplní se samo) – řazení od nejnovějších */
    createdOn: { edt: Edts.DateTime, label: "@QA:CreatedOn", readOnly: true },
    /** release, ve kterém je (bude) požadavek nasazený */
    releaseId: { edt: refEdt("qa.release", "@QA:Release") },
    /** commity řešení (vyplňuje vývoj) – podle nich se skládá release na PROD */
    commits: { edt: Text("QaCommits", "@QA:Commits", 300), help: "@QA:CommitsHelp" },
    /** operativní požadavek na vývojového agenta: co udělat, kdy zadáno, kdy předáno (agent po dokončení vymaže) */
    devRequest: { edt: enumEdt(DevRequest), readOnly: true },
    devRequestedAt: { edt: Edts.DateTime, label: "@QA:DevRequestedAt", readOnly: true },
    devDispatchedAt: { edt: Edts.DateTime, label: "@QA:DevDispatchedAt", readOnly: true },
    /** e-mail zadavateli čeká na odeslání (uat = k vyzkoušení, done = hotovo) — dávka qa.issueMail */
    mailPending: { edt: Text("QaMailPending", "@QA:MailPending", 10), readOnly: true },
    /** kde v aplikaci funkci vyzkoušet (cesta, např. /int/scale-test) — tlačítko v e-mailu K vyzkoušení vede na TEST */
    testPath: { edt: Text("QaTestPath", "@QA:TestPath", 300), help: "@QA:TestPathHelp" },
  },
  titleField: "issueNum",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["issueNum", "type", "title", "parentId", "featureId", "priority", "status", "assignedTo", "releaseId", "devRequest", "dueDate", "createdOn"],
  form: [
    { label: "@SYS:General", fields: ["issueNum", "type", "title", "parentId", "featureId", "scenarioId", "priority", "status", "order", "mirrored"] },
    // časy předání vývoji jsou v diskuzi jako záznamy (nic se nemaže)
    { label: "@QA:Responsibility", fields: ["reportedBy", "assignedTo", "dueDate", "releaseId", "commits", "testPath", "devRequest", "createdOn"] },
    { label: "@QA:DescriptionGroup", fields: ["description", "resolution"] },
  ],
  // operativně vývojovému agentovi (jen superuživatel, i hromadně ze seznamu); předá dávka qa.devDispatch
  actions: [
    // Zpracovat: v každém otevřeném stavu — vývoj si přečte stav a diskuzi a udělá další krok (rozbor, odpověď, oprava)
    { id: "devProcess", label: "@QA:DevProcess", bulk: true, adminOnly: true, when: [{ field: "status", in: OPEN }, NO_DEV] },
    // vývoj (nabídka Vývoj ▾): jen kroky, které ve stavu jdou; nic, dokud vývoj vyřizuje předchozí krok
    { id: "approveDev", label: "@QA:ApproveDev", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["new", "analysis", "returned"] }, NO_DEV] },
    { id: "devAnalyze", label: "@QA:DevAnalyze", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["new", "analysis", "approvedDev", "returned"] }, NO_DEV] },
    { id: "devProgram", label: "@QA:DevProgram", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["approvedDev", "returned"] }, NO_DEV] },
    { id: "devTest", label: "@QA:DevTest", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["fat", "development"] }, NO_DEV] },
    { id: "approveRelease", label: "@QA:ApproveRelease", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["uat"] }, NO_DEV] },
    // na PROD jen otestované (na TESTu a prošlé testem)
    { id: "devDeploy", label: "@QA:DevDeploy", bulk: true, adminOnly: true, group: "dev", when: [{ field: "status", in: ["uat", "approvedRelease"] }, NO_DEV] },
    // agent (API) po dokončení: požadavek na vývoj vyřízen
    { id: "devDone", label: "@QA:DevDone", group: "more", when: { field: "devRequest", in: ["analyze", "program", "test", "deploy"] } },
  ],
  indexes: [["devRequest", "devDispatchedAt"]],
  unique: [["issueNum"]],
  numberSeq: { field: "issueNum", seq: "QAISSUE" },
  defaultSort: { field: "createdOn", dir: "desc" },
  // detail: diskuze jako proud příspěvků (+ záznamy předání a změn stavu); související požadavky a opravy v liště
  lines: [
    {
      object: "qa.comment",
      field: "issueId",
      label: "@QA:Discussion",
      copy: false,
      feed: { text: "text", author: "author", at: "postedAt", event: "event", send: { action: "devProcess", label: "@QA:SendProcess" } },
    },
  ],
  related: [
    { object: "qa.issue", field: "parentId", label: "@QA:Related" },
    { object: "qa.issueItem", field: "issueId", label: "@QA:Items" },
  ],
});

/** Oprava / kontrolní bod souhrnného požadavku: co se opravilo a jestli to tester potvrdil. */
export const issueItem = defineObject({
  id: "qa.issueItem",
  table: "qa_issue_item",
  label: "@QA:Item",
  labelPlural: "@QA:Items",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    issueId: { edt: refEdt("qa.issue", "@QA:Issue"), mandatory: true },
    lineNum: { edt: Edts.Int, label: "@QA:LineNum", readOnly: true },
    text: { edt: Edts.Description, label: "@QA:ItemText", mandatory: true },
    status: { edt: enumEdt(ItemStatus), mandatory: true, default: "todo" },
    fixedAt: { edt: Edts.TransDate, label: "@QA:FixedAt" },
    checkedAt: { edt: Edts.TransDate, label: "@QA:CheckedAt", readOnly: true },
    note: { edt: Edts.Description, label: "@QA:ItemNote" },
  },
  titleField: "text",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["lineNum", "text", "status", "fixedAt", "checkedAt", "note"],
  form: [{ label: "@SYS:General", fields: ["issueId", "text", "status", "fixedAt", "checkedAt", "note"] }],
  defaultSort: { field: "lineNum", dir: "asc" },
});

/** Příspěvek diskuze pod požadavkem (autor a čas doplní systém). */
export const comment = defineObject({
  id: "qa.comment",
  table: "qa_comment",
  label: "@QA:Comment",
  labelPlural: "@QA:Discussion",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    issueId: { edt: refEdt("qa.issue", "@QA:Issue"), mandatory: true },
    text: { edt: Edts.Notes, label: "@QA:CommentText", mandatory: true, pasteImages: true },
    author: { edt: Text("QaAuthor", "@QA:Author", 120), readOnly: true },
    postedAt: { edt: Edts.DateTime, label: "@QA:PostedTime", readOnly: true },
    /** systémový záznam (předáno vývoji, změna stavu) — v diskuzi úsporně */
    event: { edt: Edts.NoYes, label: "@QA:Event", readOnly: true },
  },
  titleField: "author",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["postedAt", "author", "event", "text"],
  form: [{ label: "@QA:Comment", fields: ["issueId", "text", "author", "postedAt"] }],
  defaultSort: { field: "postedAt", dir: "asc" },
});

/** Druh příspěvku zpětné vazby. */
export const FeedbackKind = defineEnum({
  id: "QaFeedbackKind",
  label: "@QA:FeedbackKind",
  values: [
    { value: "idea", label: "@QA:FbIdea", color: "brand" },
    { value: "problem", label: "@QA:FbProblem", color: "danger" },
    { value: "question", label: "@QA:FbQuestion", color: "informative" },
    { value: "praise", label: "@QA:FbPraise", color: "success" },
  ],
});
export const FeedbackStatus = defineEnum({
  id: "QaFeedbackStatus",
  label: "@QA:FeedbackStatus",
  values: [
    { value: "new", label: "@QA:New", color: "informative" },
    { value: "read", label: "@QA:FbRead" },
    { value: "planned", label: "@QA:FbPlanned", color: "brand" },
    { value: "done", label: "@QA:Done", color: "success" },
    { value: "rejected", label: "@QA:Rejected", color: "subtle" },
  ],
});

/**
 * Náměty a zpětná vazba od uživatelů: co chybí, nefunguje nebo by šlo lépe. Autor a datum se doplní samy;
 * vývoj z námětu založí požadavek (Vytvořit požadavek) a odpoví. Odkaz sem vede i z pozvánky.
 */
export const feedback = defineObject({
  id: "qa.feedback",
  table: "qa_feedback",
  label: "@QA:Feedback",
  labelPlural: "@QA:Feedbacks",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    /** založený na TESTu, čeká na odeslání na PROD (zrcadlo) */
    pushPending: { edt: Edts.NoYes, label: "@QA:PushPending", readOnly: true },
    feedbackNum: { edt: Edts.Code, label: "@QA:FeedbackNum", mandatory: true },
    kind: { edt: enumEdt(FeedbackKind), mandatory: true, default: "idea" },
    title: { edt: Edts.Description, label: "@QA:Title", mandatory: true },
    text: { edt: Edts.Notes, label: "@QA:FbText", help: "@QA:FbTextHelp", pasteImages: true },
    featureId: { edt: refEdt("qa.feature", "@QA:Feature") },
    page: { edt: Text("QaFbPage", "@QA:FbPage", 300), help: "@QA:FbPageHelp" },
    status: { edt: enumEdt(FeedbackStatus), mandatory: true, default: "new" },
    /** kdo námět zadal (lze zadat za jiného uživatele) — dostává upozornění na odpověď */
    authorUserId: { edt: Edts.User, label: "@QA:FbAuthorUser", help: "@QA:FbAuthorUserHelp" },
    author: { edt: Text("QaFbAuthor", "@QA:Author", 120), help: "@QA:FbAuthorHelp" },
    postedAt: { edt: Edts.TransDate, label: "@QA:PostedAt", readOnly: true },
    issueId: { edt: refEdt("qa.issue", "@QA:Issue"), readOnly: true },
    reply: { edt: Edts.Notes, label: "@QA:FbReply", pasteImages: true },
    /** kdo je na tahu (schválit zadání, odpovědět na otázku) — dostane upozornění */
    assignedUserId: { edt: Edts.User, label: "@QA:AssignedTo", help: "@QA:FbAssignedHelp" },
    releaseId: { edt: refEdt("qa.release", "@QA:Release") },
  },
  titleField: "feedbackNum",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["feedbackNum", "kind", "title", "featureId", "author", "postedAt", "status", "assignedUserId", "issueId", "releaseId"],
  form: [
    { label: "@SYS:General", fields: ["feedbackNum", "kind", "title", "text", "featureId", "page", "author", "mirrored", "pushPending"] },
    { label: "@QA:FbHandling", fields: ["status", "assignedUserId", "postedAt", "issueId", "releaseId", "reply"] },
  ],
  unique: [["feedbackNum"]],
  numberSeq: { field: "feedbackNum", seq: "QAFEEDBACK" },
  defaultSort: { field: "feedbackNum", dir: "desc" },
  actions: [
    { id: "createIssue", label: "@QA:FbCreateIssue", when: { field: "issueId", equals: null } },
    // vývojový agent: Zpracovat (bez požadavku ho založí) — v každém otevřeném stavu; další kroky u požadavku
    { id: "devProcess", label: "@QA:DevProcess", bulk: true, adminOnly: true, when: { field: "status", in: ["new", "read", "planned"] } },
  ],
});

/**
 * Release: sada požadavků a námětů nasazená spolu — kdy a kterým commitem na TEST a na PROD.
 * Požadavky a náměty mají `releaseId`; zakládá a doplňuje ho vývoj (i agent přes API).
 */
export const release = defineObject({
  id: "qa.release",
  table: "qa_release",
  label: "@QA:Release",
  labelPlural: "@QA:Releases",
  scope: "tenant",
  fields: {
    /** kopie z PRODu (zrcadlo na TESTu, `src/server/qa-mirror.ts`) — upravuje se jen na PRODu */
    mirrored: { edt: Edts.NoYes, label: "@QA:Mirrored", help: "@QA:MirroredHelp", readOnly: true },
    releaseNum: { edt: Edts.Code, label: "@QA:ReleaseNum", mandatory: true },
    title: { edt: Edts.Description, label: "@QA:Title", mandatory: true },
    status: { edt: enumEdt(ReleaseStatus), mandatory: true, default: "planned" },
    testCommit: { edt: Text("QaTestCommit", "@QA:TestCommit", 40) },
    testAt: { edt: Edts.DateTime, label: "@QA:TestAt" },
    prodCommit: { edt: Text("QaProdCommit", "@QA:ProdCommit", 40) },
    prodAt: { edt: Edts.DateTime, label: "@QA:ProdAt" },
    notes: { edt: Edts.Notes, label: "@QA:Note" },
  },
  titleField: "releaseNum",
  lockedWhen: { field: "mirrored", equals: true },
  list: ["releaseNum", "title", "status", "testAt", "testCommit", "prodAt", "prodCommit"],
  form: [
    { label: "@SYS:General", fields: ["releaseNum", "title", "status"] },
    { label: "@QA:Deployment", fields: ["testCommit", "testAt", "prodCommit", "prodAt"] },
    { label: "@QA:Note", fields: ["notes"] },
  ],
  unique: [["releaseNum"]],
  numberSeq: { field: "releaseNum", seq: "QARELEASE" },
  defaultSort: { field: "releaseNum", dir: "desc" },
  lines: [
    { object: "qa.issue", field: "releaseId", label: "@QA:Issues", owned: false },
    { object: "qa.feedback", field: "releaseId", label: "@QA:Feedbacks", owned: false },
  ],
});

/**
 * Zpráva vývoje (noční běh): souhrn, co se opravilo a nasadilo na TEST, a dotazy k rozhodnutí. Zakládá ji vývojový agent
 * přes API; Odeslat e-mailem ji pošle superuživatelům organizace (akce mimo transakci, `src/server/dev-report.ts`).
 */
export const devReport = defineObject({
  id: "qa.devReport",
  table: "qa_dev_report",
  label: "@QA:DevReport",
  labelPlural: "@QA:DevReports",
  scope: "tenant",
  fields: {
    runDate: { edt: Edts.TransDate, label: "@QA:RunDate", mandatory: true, default: "$today" },
    title: { edt: Edts.Description, label: "@QA:Title", mandatory: true },
    summary: { edt: Edts.Notes, label: "@QA:DevSummary", pasteImages: true },
    questions: { edt: Edts.Notes, label: "@QA:DevQuestions", help: "@QA:DevQuestionsHelp" },
    // odpověď na dotazy zprávy: další běh vývojového agenta ji přečte a označí Zpracováno (docs/qa/vyvojovy-agent.md)
    answer: { edt: Edts.Notes, label: "@QA:DevAnswer", help: "@QA:DevAnswerHelp", pasteImages: true },
    answerDone: { edt: Edts.NoYes, label: "@QA:DevAnswerDone", help: "@QA:DevAnswerDoneHelp" },
    sentAt: { edt: Edts.DateTime, label: "@QA:SentAt", readOnly: true },
  },
  titleField: "title",
  list: ["runDate", "title", "sentAt", "answerDone"],
  form: [{ label: "@SYS:General", fields: ["runDate", "title", "summary", "questions", "answer", "answerDone", "sentAt"] }],
  defaultSort: { field: "runDate", dir: "desc" },
  actions: [{ id: "send", label: "@QA:DevSend", outside: true }],
});

/** stav námětu → label (text upozornění zadavateli) */
const STATUS_LABEL: Record<string, string> = { new: "New", read: "FbRead", planned: "FbPlanned", done: "Done", rejected: "Rejected" };

/** Požadavek námětu; chybí-li, založí se (problém = chyba) a námět dostane vazbu a stav Převedeno na požadavek. */
async function issueOf(data: DataApi, fb: RecordData): Promise<RecordData> {
  if (fb.issueId) {
    const have = await data.get("qa.issue", String(fb.issueId));
    if (have) return have;
  }
  const desc = [String(fb.text ?? ""), fb.page ? String(fb.page) : "", `(${String(fb.feedbackNum)}, ${String(fb.author ?? "")})`].filter(Boolean).join("\n");
  const iss = await data.create("qa.issue", {
    type: fb.kind === "problem" ? "bug" : "change",
    title: fb.title,
    featureId: fb.featureId ?? null,
    reportedBy: fb.author ?? null,
    description: desc,
  });
  await data.update("qa.feedback", String(fb.id), { issueId: iss.id, status: "planned" });
  return iss;
}

/** Záznam do diskuze požadavku (předáno vývoji, změna stavu): autor = kdo akci spustil. */
async function logEvent(ctx: EventContext, issueId: string, text: string) {
  await ctx.data.create("qa.comment", { issueId, text, event: true });
}

/** Požadavek na vývojového agenta: zpracovat, rozbor, naprogramovat (→ Schváleno k vývoji), otestovat, nasadit (jen otestované → Schváleno k nasazení). */
async function requestDev(ctx: EventContext, r: RecordData, kind: "process" | "analyze" | "program" | "test" | "deploy") {
  const data = ctx.data;
  if (r.devRequest) throw new UserError("@QA:DevBusy");
  const patch: RecordData = { devRequest: kind, devRequestedAt: new Date().toISOString(), devDispatchedAt: null };
  if (kind === "program" && ["new", "analysis", "returned"].includes(String(r.status))) patch.status = "approvedDev";
  if (kind === "deploy") {
    if (!["uat", "approvedRelease"].includes(String(r.status))) throw new UserError("@QA:DevNotApproved");
    patch.status = "approvedRelease";
  }
  await data.update("qa.issue", String(r.id), patch);
  const step = { process: "@QA:DevProcess", analyze: "@QA:DevAnalyze", program: "@QA:DevProgram", test: "@QA:DevTest", deploy: "@QA:DevDeploy" }[kind];
  await logEvent(ctx, String(r.id), ctx.t("@QA:EventRequested", { step: ctx.t(step) }));
}

/** Testovaný scénář dostane datum, pokud ho tester nevyplnil. */
const RANK: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4 };
/** řešitel požadavků ve vývoji */
export const DEVELOPER = "Claude (vývoj)";

export const qaHandlers: Record<string, ObjectHandlers> = {
  "qa.issue": {
    async beforeSave(ctx, d, isNew) {
      d.priorityRank = RANK[String(d.priority)] ?? 3;
      if (isNew && !d.createdOn) d.createdOn = new Date().toISOString();
      // změna stavu → záznam v diskuzi; k vyzkoušení (UAT) / hotový → upozornění a e-mail zadavateli námětu
      const before = !isNew && d.id ? await ctx.data.get("qa.issue", String(d.id)) : null;
      if (before && d.status && before.status !== d.status && !d.mirrored) {
        const label = (v: unknown) => ctx.t(IssueStatus.values.find((x) => x.value === v)?.label ?? String(v));
        await logEvent(ctx, String(d.id), ctx.t("@QA:EventStatus", { from: label(before.status), to: label(d.status) }));
        if (d.status === "uat" || d.status === "done") d.mailPending = String(d.status);
      }
      if (!isNew && d.id && (d.status === "uat" || d.status === "done")) {
        if (before && before.status !== d.status)
          for (const fb of await ctx.data.find("qa.feedback", { issueId: d.id }, { take: 20 })) {
            if (!fb.authorUserId || fb.authorUserId === ctx.userId) continue;
            await notify(ctx.data, {
              kind: "info",
              title: d.status === "uat" ? "@QA:IssueNotifyUat" : "@QA:IssueNotifyDone",
              params: { num: String(d.issueNum), fb: String(fb.feedbackNum), title: String(d.title ?? "").slice(0, 80) },
              href: `/qa/issue/${String(d.id)}`,
              userId: String(fb.authorUserId),
            });
          }
      }
      // vývoj bez řešitele = vývojář (Claude)
      // vývoj / vráceno z testu: řeší vývojář (Claude), pokud řešitel není jiný
      if ((d.status === "development" || d.status === "returned") && !d.assignedTo) d.assignedTo = DEVELOPER;
    },
    // operativně vývoji: požadavek čeká na předání (dávka qa.devDispatch ho do minuty pošle agentovi)
    actions: {
      approveDev: (ctx, r) => ctx.data.update("qa.issue", String(r.id), { status: "approvedDev" }).then(() => undefined),
      approveRelease: (ctx, r) => ctx.data.update("qa.issue", String(r.id), { status: "approvedRelease" }).then(() => undefined),
      devProcess: (ctx, r) => requestDev(ctx, r, "process"),
      devAnalyze: (ctx, r) => requestDev(ctx, r, "analyze"),
      devProgram: (ctx, r) => requestDev(ctx, r, "program"),
      devTest: (ctx, r) => requestDev(ctx, r, "test"),
      devDeploy: (ctx, r) => requestDev(ctx, r, "deploy"),
      // vývoj hotov: požadavek na vývoj se uvolní, čas zůstane v diskuzi jako záznam
      devDone: async (ctx, r) => {
        await ctx.data.update("qa.issue", String(r.id), { devRequest: null, devDispatchedAt: null });
        await logEvent(ctx, String(r.id), ctx.t("@QA:EventDone"));
      },
    },
  },
  "qa.issueItem": {
    async beforeSave(ctx, d, isNew) {
      if (isNew && !d.lineNum) {
        const [last] = await ctx.data.find("qa.issueItem", { issueId: d.issueId }, { take: 1, orderBy: { lineNum: "desc" } });
        d.lineNum = Number(last?.lineNum ?? 0) + 1;
      }
      const today = new Date().toISOString().slice(0, 10);
      if (d.status === "fixed" && !d.fixedAt) d.fixedAt = today;
      // potvrzení testerem (funguje / nefunguje) = datum ověření
      if (d.status === "ok" || d.status === "failing") d.checkedAt = today;
      else d.checkedAt = null;
    },
    async afterSave(ctx, d) {
      // stále nefunguje → požadavek v testu / hotový se vrací do vývoje
      if (d.status !== "failing") return;
      const iss = await ctx.data.get("qa.issue", String(d.issueId));
      if (iss && ["fat", "uat", "done"].includes(String(iss.status))) await ctx.data.update("qa.issue", String(iss.id), { status: "returned", assignedTo: iss.assignedTo || DEVELOPER });
    },
  },
  "qa.comment": {
    beforeSave(ctx, d, isNew) {
      // autor a čas doplní systém (kopie z PRODu je má)
      if (isNew && !d.mirrored) {
        d.author = ctx.userName ?? null;
        d.postedAt = new Date().toISOString();
      }
    },
  },
  "qa.feedback": {
    async beforeSave(ctx, d, isNew) {
      const nameOf = (id: unknown) => ctx.users?.find((u) => u.id === id)?.name ?? null;
      const before = isNew || !d.id ? null : await ctx.data.get("qa.feedback", String(d.id));
      // TEST se zrcadlem PRODu: nový námět odešle dávka qa.mirror na PROD (tam dostane číslo a vrátí se jako kopie)
      if (isNew && process.env.SHANON_QA_MIRROR_URL && !d.mirrored) d.pushPending = true;
      if (isNew) {
        // zadavatel = přihlášený, nebo vybraný uživatel (námět za někoho jiného)
        if (!d.authorUserId && !d.author) d.authorUserId = ctx.userId;
        d.postedAt = new Date().toISOString().slice(0, 10);
      }
      // jméno podle vybraného uživatele (ručně psané jméno zůstane, když se uživatel nemění)
      if (d.authorUserId && (isNew ? !d.author : before?.authorUserId !== d.authorUserId)) d.author = nameOf(d.authorUserId) ?? d.author ?? null;
      if (isNew && !d.author) d.author = ctx.userName ?? null;
      // přiřazení → upozornění přiřazenému (ne tomu, kdo přiřazuje)
      if (d.assignedUserId && d.assignedUserId !== ctx.userId && (isNew || before?.assignedUserId !== d.assignedUserId) && d.feedbackNum) {
        await notify(ctx.data, {
          kind: "info",
          title: "@QA:FbNotifyAssigned",
          params: { num: String(d.feedbackNum), title: String(d.title ?? "").slice(0, 80) },
          href: d.id ? `/qa/feedback/${String(d.id)}` : "/qa/feedback?filter.assignedUserId=me",
          userId: String(d.assignedUserId),
        });
      }
      // odpověď / změna stavu → upozornění zadavateli (ne tomu, kdo odpovídá)
      if (before && d.authorUserId && d.authorUserId !== ctx.userId && (before.reply !== d.reply || before.status !== d.status)) {
        await notify(ctx.data, {
          kind: "info",
          title: d.reply && before.reply !== d.reply ? "@QA:FbNotifyReply" : "@QA:FbNotifyStatus",
          params: { num: String(d.feedbackNum), title: String(d.title ?? "").slice(0, 80), status: `@QA:${STATUS_LABEL[String(d.status)] ?? "New"}` },
          href: `/qa/feedback/${String(d.id)}`,
          userId: String(d.authorUserId),
        });
      }
    },
    // nový námět → upozornění správcům (superuživatelům), kromě toho, kdo ho zapsal
    async afterSave(ctx, d, isNew) {
      if (!isNew) return;
      for (const u of ctx.users ?? []) {
        if (u.role !== "admin" || u.id === ctx.userId) continue;
        await notify(ctx.data, {
          kind: "info",
          title: "@QA:FbNotifyNew",
          params: { num: String(d.feedbackNum), title: String(d.title ?? "").slice(0, 80), author: String(d.author ?? "") },
          href: `/qa/feedback/${String(d.id)}`,
          userId: u.id,
        });
      }
    },
    actions: {
      // námět → požadavek (problém = chyba), vazba zpět a stav Převedeno na požadavek
      async createIssue(ctx, fb) {
        const iss = await issueOf(ctx.data, fb);
        return { open: { object: "qa.issue", id: String(iss.id) } };
      },
      // námět → vývojový agent: akce na požadavku námětu (bez požadavku se založí)
      devProcess: async (ctx, fb) => requestDev(ctx, await issueOf(ctx.data, fb), "process"),
      devAnalyze: async (ctx, fb) => requestDev(ctx, await issueOf(ctx.data, fb), "analyze"),
      devProgram: async (ctx, fb) => requestDev(ctx, await issueOf(ctx.data, fb), "program"),
      devTest: async (ctx, fb) => requestDev(ctx, await issueOf(ctx.data, fb), "test"),
      devDeploy: async (ctx, fb) => requestDev(ctx, await issueOf(ctx.data, fb), "deploy"),
    },
  },
  "qa.scenario": {
    beforeSave(_ctx, d) {
      if (d.result && d.result !== "notRun" && !d.testedAt) d.testedAt = new Date().toISOString().slice(0, 10);
    },
  },
};

export default defineModule({
  id: "qa",
  label: "@QA:Module",
  description: "@QA:ModuleDesc",
  icon: "Beaker",
  dependsOn: ["sys"],
  enums: [FeatureStatus, TestStage, TestResult, IssueType, Priority, IssueStatus, ItemStatus, ChangeKind, FeedbackKind, FeedbackStatus, ReleaseStatus, DevRequest],
  objects: [feature, scenario, issue, issueItem, comment, changelog, feedback, release, devReport],
  menu: [
    { label: "@QA:Module", items: [{ object: "qa.feedback", href: "/qa/feedback?filter.authorUserId=me", label: "@QA:MyFeedbacks" }, { object: "qa.feedback" }, { object: "qa.issue" }, { object: "qa.scenario" }, { object: "qa.release" }, { object: "qa.changelog" }, { object: "qa.devReport" }] },
    { label: "@QA:Module", kind: "functions", items: [{ href: "/qa/aktuality", label: "@QA:News" }, { href: "/qa/prezentace", label: "@QA:ShowcaseInvite", superOnly: true }] },
    { label: "@SYS:Setup", items: [{ object: "qa.feature" }] },
  ],
  // řada je per firma (číselné řady patří firmě); požadavky jsou sdílené v tenantovi
  // operativní požadavky vývoji (Naprogramovat / Otestovat / Nasadit) → vývojový agent, do minuty (src/server/dev-dispatch.ts)
  jobs: [
    { id: "qa.devDispatch", label: "@QA:DevDispatch", outside: true, default: { recurrence: "minutes", every: 1 }, run: async () => undefined },
    // e-mail zadavateli: požadavek k vyzkoušení / hotový (src/server/issue-mail.ts)
    { id: "qa.issueMail", label: "@QA:IssueMailJob", outside: true, default: { recurrence: "minutes", every: 2 }, run: async () => undefined },
    // TEST: náměty a požadavky z PRODu (SHANON_QA_MIRROR_URL/KEY/TENANT_ID), nové náměty z TESTu na PROD (src/server/qa-mirror.ts);
    // úloha se zakládá vypnutá v každé firmě — zapnout jen v jedné (data jsou společná organizaci)
    { id: "qa.mirror", label: "@QA:MirrorJob", outside: true, default: { recurrence: "minutes", every: 2, active: false }, run: async () => undefined },
  ],
  numberSeqs: [
    { code: "QAISSUE", name: "@QA:Issues", format: "CR{YY}-{####}", usedFor: "qa.issue" },
    { code: "QAFEEDBACK", name: "@QA:Feedbacks", format: "NAM{YY}-{####}", usedFor: "qa.feedback" },
    { code: "QARELEASE", name: "@QA:Releases", format: "R{YY}-{###}", usedFor: "qa.release" },
  ],
  labels: {
    cs: {
      Returned: "Vráceno do vývoje",
      Feedback: "Námět",
      Feedbacks: "Náměty a zpětná vazba",
      MyFeedbacks: "Moje náměty",
      Mirrored: "Kopie z PRODu",
      MirroredHelp: "Záznam se vede na PRODu a sem se každé 2 minuty kopíruje – upravuje se na PRODu (stejná adresa, jen shanon.up.railway.app).",
      PushPending: "Čeká na odeslání na PROD",
      MirrorJob: "Náměty a požadavky z PRODu",
      ApprovedDev: "Schváleno k vývoji",
      ApprovedRelease: "Schváleno k nasazení",
      ReleaseStatus: "Stav releasu",
      RelPlanned: "Připravuje se",
      RelTest: "Na TESTu",
      RelProd: "Na PRODu",
      DevRequest: "Požadavek na vývoj",
      DevAnalyze: "Rozbor",
      DevProcess: "Zpracovat",
      SendProcess: "Odeslat a zpracovat",
      DevBusy: "Vývoj ještě vyřizuje předchozí krok.",
      EventRequested: "Předáno vývoji: {step}",
      EventStatus: "Stav: {from} → {to}",
      EventDone: "Vyřízeno vývojem",
      EventDispatched: "Převzal vývojový agent",
      Event: "Záznam systému",
      Related: "Související požadavky",
      MailPending: "E-mail čeká",
      IssueMailUatSubject: "K vyzkoušení: {title}",
      IssueMailDoneSubject: "Hotovo: {title}",
      IssueMailUatIntro: "Požadavek {num} je nasazený k vyzkoušení na testovacím prostředí (TEST). Vyzkoušejte ho prosím a napište do diskuze, jestli funguje.",
      IssueMailDoneIntro: "Požadavek {num} je hotový.",
      IssueMailOpen: "Otevřít požadavek",
      IssueMailOpenTest: "Otevřít požadavek na TESTu",
      IssueMailWhere: "Kde vyzkoušet",
      IssueMailTry: "Vyzkoušet na TESTu",
      IssueMailSteps: "Postup testování je v diskuzi požadavku. Výsledek prosím napište tamtéž.",
      TestPath: "Kde vyzkoušet",
      TestPathHelp: "Adresa v aplikaci, např. /int/scale-test. E-mail K vyzkoušení na ni dá tlačítko na testovacím prostředí.",

      IssueMailJob: "E-mail zadavateli požadavku",
      ApproveDev: "Schválit k vývoji",
      ApproveRelease: "Schválit k nasazení",
      DevProgram: "Naprogramovat",
      DevTest: "Otestovat",
      DevDeploy: "Nasadit na PROD",
      DevRequestedAt: "Zadáno vývoji",
      DevDispatchedAt: "Předáno vývoji",
      DevDispatch: "Předat požadavky vývoji",
      DevDone: "Vyřízeno vývojem",
      DevDispatchOff: "Vývojový agent není napojený (SHANON_DEV_FIRE_URL, SHANON_DEV_FIRE_TOKEN).",
      DevDispatched: "Předáno vývoji: {list}",
      DevNotApproved: "Nasadit lze jen požadavek, který je na TESTu a prošel testem (UAT, Schváleno k nasazení).",
      Release: "Release",
      Releases: "Releasy",
      ReleaseNum: "Číslo releasu",
      Deployment: "Nasazení",
      TestCommit: "Commit na TESTu",
      TestAt: "Na TESTu od",
      ProdCommit: "Commit na PRODu",
      ProdAt: "Na PRODu od",
      Commits: "Commity",
      CommitsHelp: "Commity řešení (oddělené mezerou) – podle nich se skládá release na PROD.",
      FbAssignedHelp: "Kdo je na tahu – schválit zadání, odpovědět na otázku. Dostane upozornění.",
      FbNotifyAssigned: "Námět {num} je přiřazený vám: {title}",
      CreatedOn: "Vytvořeno",
      DevReport: "Zpráva vývoje",
      DevReports: "Zprávy vývoje",
      RunDate: "Datum běhu",
      DevSummary: "Souhrn",
      DevQuestions: "Dotazy k rozhodnutí",
      DevQuestionsHelp: "Co vývoj potřebuje vědět – nejasné náměty, větší změny, konzultace. Prázdné = nic.",
      SentAt: "Odesláno",
      DevSend: "Odeslat e-mailem",
      DevMailSubject: "Shanon – zpráva vývoje {date}: {title}",
      DevMailQuestions: "Potřebuji vaše rozhodnutí",
      DevMailOpen: "Otevřít zprávu",
      DevAnswer: "Odpověď",
      DevAnswerHelp: "Odpověď na dotazy (klidně po řádcích s číslem). Přečte ji další běh vývoje.",
      DevAnswerDone: "Zpracováno vývojem",
      DevAnswerDoneHelp: "Vývoj odpověď přečetl a zapracoval. Zrušením se odpověď zpracuje znovu.",
      DevMailAnswer: "Odpovědět můžete přímo ve zprávě v poli Odpověď.",
      DevNoRecipients: "Organizace nemá superuživatele s e-mailem.",
      FeedbackNum: "Číslo",
      FeedbackKind: "Druh",
      FeedbackStatus: "Stav",
      FbIdea: "Námět",
      FbProblem: "Problém",
      FbQuestion: "Dotaz",
      FbPraise: "Pochvala",
      FbRead: "Přečteno",
      FbPlanned: "Převedeno na požadavek",
      FbText: "Popis",
      FbTextHelp: "Co jste dělali, co jste čekali a co se stalo. U námětu stačí, co by vám pomohlo. Snímek obrazovky vložíte do textu přes Ctrl+V (po uložení námětu).",
      FbPage: "Kde (adresa stránky)",
      FbPageHelp: "Zkopírujte adresu z prohlížeče, ať víme, o kterou obrazovku jde.",
      FbHandling: "Vyřízení",
      FbReply: "Odpověď",
      FbCreateIssue: "Vytvořit požadavek",
      FbAuthorUser: "Zadavatel",
      FbAuthorUserHelp: "Kdo námět zadal – lze vybrat jiného uživatele (zapisujete za něj). Dostává upozornění na odpověď.",
      FbAuthorHelp: "Doplní se samo podle přihlášeného. Zapisujete-li za někoho jiného, napište jeho jméno.",
      FbNotifyNew: "Nový námět {num}: {title} ({author})",
      FbNotifyReply: "Odpověď na váš námět {num}: {title}",
      FbNotifyStatus: "Námět {num} ({title}): {status}",
      IssueNotifyUat: "K vyzkoušení: {title} (požadavek {num} z vašeho námětu {fb})",
      IssueNotifyDone: "Hotovo: {title} (požadavek {num} z vašeho námětu {fb})",
      Module: "Testování a vývoj",
      ChangelogEntry: "Záznam deníku vývoje",
      Changelog: "Deník vývoje",
      ShowcaseInvite: "Prezentace a pozvánky",
      InviteDesc: "Prezentační stránka s videem a žádostí o demo. Zvací e-mail pošlete na jednu nebo víc adres – každý příjemce dostane vlastní e-mail.",
      InvitePage: "Prezentační stránka",
      InviteOpen: "Otevřít",
      InviteCopy: "Kopírovat odkaz",
      InviteCopied: "Odkaz je zkopírovaný.",
      InviteVideo: "Video",
      InviteNoVideo: "Prezentace nemá video (Integrace → Portály → prezentace → Video).",
      InviteNoShowcase: "Organizace nemá aktivní prezentaci. Založte ji v Integrace → Portály s účelem Prezentace a žádost o demo.",
      InviteRecipients: "Komu",
      InviteRecipientsHelp: "Jedna nebo víc e-mailových adres oddělených čárkou, středníkem nebo novým řádkem (nejvýš {max}).",
      InviteNote: "Osobní vzkaz",
      InviteNoteHelp: "Nepovinné – vloží se na začátek e-mailu.",
      InviteSend: "Odeslat pozvánku",
      InviteSent: "Odesláno: {n}",
      InviteFailed: "Neodesláno",
      InviteInvalid: "Neplatné adresy: {list}",
      InviteNoRecipients: "Zadejte aspoň jednu e-mailovou adresu.",
      InviteTooMany: "Najednou lze poslat nejvýš {max} pozvánek.",
      InviteSubject: "Pozvánka: {title}",
      InviteDefaultText: "zveme vás k vyzkoušení Shanonu – účetnictví, fakturace a pokladny pro malé firmy.",
      InviteVideoText: "Podívejte se na krátké video a vyzkoušejte Shanon zdarma – na své firmě, nebo na ukázkové.",
      InviteVideoHeading: "Prezentační video",
      InviteVideoNote: "Krátká ukázka toho, co Shanon umí.",
      InviteVideoLink: "▶ Přehrát video",
      InviteFeatures: "Přednosti",
      InviteFooter: "Pozvánku posílá {name}. Shanon – účetnictví, fakturace a pokladna pro malé firmy.",
      News: "Aktuality",
      NewsDesc: "Co je nového v aplikaci: nasazené funkce, změny a opravy.",
      NewsSearch: "Hledat v aktualitách",
      NewsAll: "Vše",
      NewsEmpty: "Nic nenalezeno.",
      ChangeKind: "Druh",
      KindFeature: "Nová funkce",
      KindChange: "Změna",
      KindFix: "Oprava",
      ReleasedAt: "Nasazeno na PROD",
      ChangeTitle: "Stručně",
      ChangeBody: "Popis a použití",
      ChangeBodyHelp: "O co jde a jak se to používá. Odstavce oddělte prázdným řádkem, odrážka začíná „- “.",
      Commit: "Verze / commit",
      Published: "Zobrazit v Aktualitách",
      ModuleDesc: "Klíčové funkce a jejich stav, testovací scénáře FAT/UAT, požadavky na změny a chyby.",
      Feature: "Funkce",
      Features: "Klíčové funkce",
      FeatureStatus: "Stav funkce",
      Area: "Oblast / modul",
      Owner: "Garant",
      Planned: "Plánováno",
      Development: "Vývoj",
      Fat: "FAT",
      Uat: "UAT",
      Live: "V provozu",
      Scenario: "Testovací scénář",
      Scenarios: "Testovací scénáře",
      Stage: "Fáze testu",
      Steps: "Postup",
      Expected: "Očekávaný výsledek",
      Result: "Výsledek",
      NotRun: "Netestováno",
      Passed: "Prošlo",
      Failed: "Neprošlo",
      Blocked: "Blokováno",
      TestedAt: "Testováno dne",
      Tester: "Tester",
      Note: "Poznámka",
      Issue: "Požadavek",
      Issues: "Požadavky a chyby",
      IssueNum: "Číslo",
      IssueType: "Typ",
      Change: "Změna (CR)",
      Bug: "Chyba",
      Task: "Úkol",
      Title: "Název",
      Priority: "Priorita",
      Low: "Nízká",
      Medium: "Střední",
      High: "Vysoká",
      Critical: "Kritická",
      IssueStatus: "Stav",
      New: "Nový",
      Analysis: "Analýza",
      Done: "Hotovo",
      Rejected: "Zamítnuto",
      Order: "Pořadí",
      ReportedBy: "Zadal",
      AssignedTo: "Řeší",
      DueDate: "Termín",
      Resolution: "Řešení",
      Responsibility: "Odpovědnost",
      DescriptionGroup: "Popis",
      Comment: "Příspěvek",
      Discussion: "Diskuze",
      Parent: "Souhrnný požadavek",
      Children: "Dílčí požadavky",
      Items: "Opravy",
      Item: "Oprava",
      ItemText: "Co se opravuje",
      ItemStatus: "Stav opravy",
      ItemTodo: "Čeká",
      ItemFixed: "Opraveno – k ověření",
      ItemOk: "Funguje",
      ItemFailing: "Stále nefunguje",
      FixedAt: "Opraveno dne",
      CheckedAt: "Ověřeno dne",
      ItemNote: "Poznámka",
      LineNum: "Pořadí",
      CommentText: "Text",
      Author: "Autor",
      PostedAt: "Datum",
      PostedTime: "Čas",
    },
    en: {
      Feedback: "Suggestion",
      Feedbacks: "Suggestions and feedback",
      MyFeedbacks: "My suggestions",
      Mirrored: "Copy from PROD",
      MirroredHelp: "The record lives on PROD and is copied here every 2 minutes – edit it on PROD (same address, on shanon.up.railway.app).",
      PushPending: "Waiting to be sent to PROD",
      MirrorJob: "Suggestions and requests from PROD",
      ApprovedDev: "Approved for development",
      ApprovedRelease: "Approved for release",
      ReleaseStatus: "Release status",
      RelPlanned: "In preparation",
      RelTest: "On TEST",
      RelProd: "On PROD",
      DevRequest: "Development request",
      DevAnalyze: "Analysis",
      DevProcess: "Process",
      SendProcess: "Send and process",
      DevBusy: "Development is still handling the previous step.",
      EventRequested: "Handed to development: {step}",
      EventStatus: "Status: {from} → {to}",
      EventDone: "Handled by development",
      EventDispatched: "Taken over by the development agent",
      Event: "System entry",
      Related: "Related requests",
      MailPending: "E-mail pending",
      IssueMailUatSubject: "Ready to test: {title}",
      IssueMailDoneSubject: "Done: {title}",
      IssueMailUatIntro: "Request {num} is deployed for testing on the test environment. Please try it and write in the discussion whether it works.",
      IssueMailDoneIntro: "Request {num} is done.",
      IssueMailOpen: "Open request",
      IssueMailOpenTest: "Open the request on TEST",
      IssueMailWhere: "Where to test",
      IssueMailTry: "Try it on TEST",
      IssueMailSteps: "The test steps are in the request discussion. Please write the result there.",
      TestPath: "Where to test",
      TestPathHelp: "Path in the app, e.g. /int/scale-test. The ready-to-test e-mail links to it on the test environment.",

      IssueMailJob: "E-mail to the request reporter",
      ApproveDev: "Approve for development",
      ApproveRelease: "Approve for release",
      DevProgram: "Develop",
      DevTest: "Test",
      DevDeploy: "Deploy to PROD",
      DevRequestedAt: "Requested",
      DevDispatchedAt: "Handed over",
      DevDispatch: "Hand requests over to development",
      DevDone: "Done by development",
      DevDispatchOff: "The development agent is not connected (SHANON_DEV_FIRE_URL, SHANON_DEV_FIRE_TOKEN).",
      DevDispatched: "Handed over to development: {list}",
      DevNotApproved: "Only a request that is on TEST and passed testing can be deployed (UAT, Approved for release).",
      Release: "Release",
      Releases: "Releases",
      ReleaseNum: "Release number",
      Deployment: "Deployment",
      TestCommit: "TEST commit",
      TestAt: "On TEST since",
      ProdCommit: "PROD commit",
      ProdAt: "On PROD since",
      Commits: "Commits",
      CommitsHelp: "Commits of the solution (space separated) – the PROD release is assembled from them.",
      FbAssignedHelp: "Whose turn it is – approve the spec, answer a question. They get a notification.",
      FbNotifyAssigned: "Suggestion {num} is assigned to you: {title}",
      CreatedOn: "Created",
      DevReport: "Development report",
      DevReports: "Development reports",
      RunDate: "Run date",
      DevSummary: "Summary",
      DevQuestions: "Questions to decide",
      DevQuestionsHelp: "What development needs to know – unclear suggestions, larger changes, consultations. Empty = nothing.",
      SentAt: "Sent",
      DevSend: "Send by e-mail",
      DevMailSubject: "Shanon – development report {date}: {title}",
      DevMailQuestions: "Your decision is needed",
      DevMailOpen: "Open report",
      DevAnswer: "Answer",
      DevAnswerHelp: "Answer to the questions (line by line with the number is fine). The next development run reads it.",
      DevAnswerDone: "Processed by development",
      DevAnswerDoneHelp: "Development has read and processed the answer. Untick to process it again.",
      DevMailAnswer: "You can reply directly in the report, in the Answer field.",
      DevNoRecipients: "The organization has no superuser with an e-mail.",
      FeedbackNum: "Number",
      FeedbackKind: "Kind",
      FeedbackStatus: "Status",
      FbIdea: "Suggestion",
      FbProblem: "Problem",
      FbQuestion: "Question",
      FbPraise: "Praise",
      FbRead: "Read",
      FbPlanned: "Turned into a request",
      FbText: "Description",
      FbTextHelp: "What you did, what you expected and what happened. For a suggestion, what would help you. Paste a screenshot into the text with Ctrl+V (after saving).",
      FbPage: "Where (page address)",
      FbPageHelp: "Copy the address from the browser so we know which screen it is about.",
      FbHandling: "Handling",
      FbReply: "Reply",
      FbCreateIssue: "Create request",
      FbAuthorUser: "Submitted by",
      FbAuthorUserHelp: "Who submitted the suggestion – you can pick another user (entering it on their behalf). They get notified about the reply.",
      FbAuthorHelp: "Filled in automatically from the signed-in user. If you write on behalf of someone else, type their name.",
      FbNotifyNew: "New suggestion {num}: {title} ({author})",
      FbNotifyReply: "Reply to your suggestion {num}: {title}",
      FbNotifyStatus: "Suggestion {num} ({title}): {status}",
      IssueNotifyUat: "Ready to test: {title} (request {num} from your suggestion {fb})",
      IssueNotifyDone: "Done: {title} (request {num} from your suggestion {fb})",
      Returned: "Returned to development",
      Module: "Testing and development",
      ChangelogEntry: "Development log entry",
      Changelog: "Development log",
      ShowcaseInvite: "Showcase and invitations",
      InviteDesc: "Showcase page with video and demo request. Send the invitation to one or more addresses – each recipient gets their own e-mail.",
      InvitePage: "Showcase page",
      InviteOpen: "Open",
      InviteCopy: "Copy link",
      InviteCopied: "Link copied.",
      InviteVideo: "Video",
      InviteNoVideo: "The showcase has no video (Integration → Portals → showcase → Video).",
      InviteNoShowcase: "The organization has no active showcase. Create one in Integration → Portals with purpose Showcase and demo request.",
      InviteRecipients: "To",
      InviteRecipientsHelp: "One or more e-mail addresses separated by comma, semicolon or new line (at most {max}).",
      InviteNote: "Personal note",
      InviteNoteHelp: "Optional – inserted at the start of the e-mail.",
      InviteSend: "Send invitation",
      InviteSent: "Sent: {n}",
      InviteFailed: "Not sent",
      InviteInvalid: "Invalid addresses: {list}",
      InviteNoRecipients: "Enter at least one e-mail address.",
      InviteTooMany: "At most {max} invitations can be sent at once.",
      InviteSubject: "Invitation: {title}",
      InviteDefaultText: "we invite you to try Shanon – accounting, invoicing and point of sale for small businesses.",
      InviteVideoText: "Watch the short video and try Shanon for free – with your own company or a sample one.",
      InviteVideoHeading: "Showcase video",
      InviteVideoNote: "A short look at what Shanon can do.",
      InviteVideoLink: "▶ Play video",
      InviteFeatures: "Highlights",
      InviteFooter: "Invitation sent by {name}. Shanon – accounting, invoicing and point of sale for small businesses.",
      News: "What's new",
      NewsDesc: "What's new in the app: released features, changes and fixes.",
      NewsSearch: "Search the news",
      NewsAll: "All",
      NewsEmpty: "Nothing found.",
      ChangeKind: "Kind",
      KindFeature: "New feature",
      KindChange: "Change",
      KindFix: "Fix",
      ReleasedAt: "Released to PROD",
      ChangeTitle: "Summary",
      ChangeBody: "Description and usage",
      ChangeBodyHelp: "What it is and how to use it. Separate paragraphs with an empty line, bullets start with „- “.",
      Commit: "Version / commit",
      Published: "Show in What's new",
      ModuleDesc: "Key features and their status, FAT/UAT test scenarios, change requests and bugs.",
      Feature: "Feature",
      Features: "Key features",
      FeatureStatus: "Feature status",
      Area: "Area / module",
      Owner: "Owner",
      Planned: "Planned",
      Development: "Development",
      Fat: "FAT",
      Uat: "UAT",
      Live: "Live",
      Scenario: "Test scenario",
      Scenarios: "Test scenarios",
      Stage: "Test stage",
      Steps: "Steps",
      Expected: "Expected result",
      Result: "Result",
      NotRun: "Not run",
      Passed: "Passed",
      Failed: "Failed",
      Blocked: "Blocked",
      TestedAt: "Tested on",
      Tester: "Tester",
      Note: "Note",
      Issue: "Request",
      Issues: "Requests and bugs",
      IssueNum: "Number",
      IssueType: "Type",
      Change: "Change (CR)",
      Bug: "Bug",
      Task: "Task",
      Title: "Title",
      Priority: "Priority",
      Low: "Low",
      Medium: "Medium",
      High: "High",
      Critical: "Critical",
      IssueStatus: "Status",
      New: "New",
      Analysis: "Analysis",
      Done: "Done",
      Rejected: "Rejected",
      Order: "Order",
      ReportedBy: "Reported by",
      AssignedTo: "Assigned to",
      DueDate: "Due date",
      Resolution: "Resolution",
      Responsibility: "Responsibility",
      DescriptionGroup: "Description",
      Comment: "Comment",
      Discussion: "Discussion",
      Parent: "Parent request",
      Children: "Sub-requests",
      Items: "Fixes",
      Item: "Fix",
      ItemText: "What is fixed",
      ItemStatus: "Fix status",
      ItemTodo: "Pending",
      ItemFixed: "Fixed – to verify",
      ItemOk: "Works",
      ItemFailing: "Still failing",
      FixedAt: "Fixed on",
      CheckedAt: "Verified on",
      ItemNote: "Note",
      LineNum: "Order",
      CommentText: "Text",
      Author: "Author",
      PostedAt: "Date",
      PostedTime: "Time",
    },
  },
});
