"use client";

/**
 * Správa uživatelů: superuživatel všechny, správce firmy jen uživatele
 * svých firem. U každé firmy: přístup, správce firmy, role.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Badge,
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Drawer,
  DrawerBody,
  DrawerFooter,
  DrawerHeader,
  DrawerHeaderTitle,
  Dropdown,
  Field,
  Input,
  makeStyles,
  MessageBar,
  MessageBarBody,
  Option,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableHeaderCell,
  TableRow,
  Text,
  tokens,
} from "@fluentui/react-components";
import { Add24Regular, Delete24Regular, Dismiss24Regular, Edit24Regular } from "@fluentui/react-icons";
import { deleteUserAction, saveUserAction, sendUserMailAction, type UserCompanyInput, type UserInput } from "@/app/actions";
import { ActionBar, Crumbs, PageContent, Spacer } from "./page";
import { useShortcuts } from "./shortcuts";
import { toast } from "./toast";

interface User {
  id: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  superUser: boolean;
  active: boolean;
  lang: string;
  companies: UserCompanyInput[];
  companyCodes: string;
  /** pozvánka odešla, heslo si zatím nenastavil */
  invited: boolean;
}

type Labels = Record<
  | "new"
  | "edit"
  | "save"
  | "cancel"
  | "close"
  | "name"
  | "firstName"
  | "lastName"
  | "newPassword"
  | "email"
  | "superUser"
  | "active"
  | "lang"
  | "roles"
  | "companies"
  | "userCompanies"
  | "access"
  | "companyAdmin"
  | "companyAdd"
  | "companyRemove"
  | "companyNone"
  | "rolesNone"
  | "password"
  | "passwordHelp"
  | "user"
  | "general"
  | "delete"
  | "deleteConfirm"
  | "sendInvite"
  | "sendInviteHint"
  | "inviteConfirm"
  | "inviteYes"
  | "inviteNo"
  | "inviteAgain"
  | "resetPassword"
  | "resetConfirm"
  | "inviteSent"
  | "resetSent"
  | "mailNotConfigured"
  | "invited",
  string
>;

const useStyles = makeStyles({
  card: {
    backgroundColor: tokens.colorNeutralBackground1,
    border: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    overflowX: "auto",
  },
  row: { cursor: "pointer" },
  form: { display: "flex", flexDirection: "column", gap: "12px" },
  section: {
    fontWeight: tokens.fontWeightSemibold,
    paddingBottom: "6px",
    marginTop: "8px",
    borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
  },
  ctable: { borderCollapse: "collapse", width: "100%", fontSize: tokens.fontSizeBase200 },
  cth: { textAlign: "left", fontWeight: tokens.fontWeightSemibold, padding: "4px 6px", color: tokens.colorNeutralForeground3, borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  ctd: { padding: "2px 6px", borderBottom: `1px solid ${tokens.colorNeutralStroke3}`, verticalAlign: "middle" },
  roleDrop: { minWidth: "0", width: "100%" },
  cadd: { display: "flex", gap: "8px", alignItems: "center" },
});

export function UsersView({
  crumbs,
  canSuper,
  users,
  companies,
  roles,
  labels,
}: {
  crumbs: { label: string; href?: string }[];
  /** editor je superuživatel (smí dělat superuživatele) */
  canSuper: boolean;
  users: User[];
  /** firmy, ve kterých editor smí přiřazovat */
  companies: { id: string; label: string }[];
  roles: { id: string; label: string }[];
  labels: Labels;
}) {
  const s = useStyles();
  const router = useRouter();
  const [edit, setEdit] = useState<UserInput | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>();
  const [info, setInfo] = useState<{ intent: "success" | "warning"; text: string }>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, start] = useTransition();

  const open = (u: User | null) => {
    setErrors({});
    setMessage(undefined);
    setEdit(
      u
        ? { id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, superUser: u.superUser, active: u.active, lang: u.lang, companies: u.companies, password: "" }
        : { id: null, firstName: "", lastName: "", email: "", superUser: false, active: true, lang: "cs", password: "", sendInvite: true, companies: [] },
    );
  };
  const assignment = (companyId: string) => edit?.companies.find((a) => a.companyId === companyId);
  const setAssignment = (companyId: string, a: UserCompanyInput | null) =>
    edit &&
    setEdit({
      ...edit,
      companies: [...edit.companies.filter((x) => x.companyId !== companyId), ...(a ? [a] : [])],
    });

  /** pozvánka e-mailem se vždy potvrzuje dialogem (nový uživatel bez hesla / poslat znovu) */
  const [confirmInvite, setConfirmInvite] = useState<"new" | "again" | null>(null);
  const needsInvite = !!edit && !edit.id && !edit.password;
  const save = () => {
    if (needsInvite) setConfirmInvite("new");
    else doSave();
  };
  const doSave = () =>
    start(async () => {
      if (!edit) return;
      setConfirmInvite(null);
      const res = await saveUserAction({ ...edit, sendInvite: !edit.id && !edit.password });
      if (!res.ok) {
        setErrors(res.errors ?? {});
        setMessage(res.message);
        return;
      }
      // nový uživatel s pozvánkou: říct, jestli e-mail odešel
      if (!edit.id && !edit.password) {
        const text = res.data?.mailed ? labels.inviteSent.replace("{email}", edit.email.trim()) : (res.data?.mailError ?? labels.mailNotConfigured);
        setInfo({ intent: res.data?.mailed ? "success" : "warning", text });
        toast(text, res.data?.mailed ? "success" : "warning");
      } else setInfo(undefined);
      setEdit(null);
      router.refresh();
    });
  /** pozvánka znovu / reset hesla — odkaz e-mailem */
  const sendMail = (kind: "invite" | "reset") =>
    start(async () => {
      if (!edit?.id) return;
      setConfirmReset(false);
      setConfirmInvite(null);
      const res = await sendUserMailAction(edit.id, kind);
      if (!res.ok) return setMessage(res.message);
      const text = res.data.mailed ? (kind === "invite" ? labels.inviteSent : labels.resetSent).replace("{email}", edit.email) : labels.mailNotConfigured;
      setInfo({ intent: res.data.mailed ? "success" : "warning", text });
      toast(text, res.data.mailed ? "success" : "warning");
      setEdit(null);
      router.refresh();
    });
  useShortcuts({ new: () => open(null) }, !edit);
  useShortcuts({ save }, !!edit);
  const [confirmDel, setConfirmDel] = useState<User | null>(null);
  const [delMsg, setDelMsg] = useState<string>();
  const remove = () =>
    start(async () => {
      if (!confirmDel) return;
      const res = await deleteUserAction(confirmDel.id);
      if (!res.ok) return setDelMsg(res.message);
      setConfirmDel(null);
      setDelMsg(undefined);
      router.refresh();
    });

  return (
    <>
      <ActionBar>
        <Crumbs items={crumbs} />
        <Spacer />
        <Button appearance="primary" icon={<Add24Regular />} onClick={() => open(null)}>
          {labels.new}
        </Button>
        <Button icon={<Edit24Regular />} disabled={!selected} onClick={() => open(users.find((u) => u.id === selected) ?? null)}>
          {labels.edit}
        </Button>
        <Button icon={<Delete24Regular />} disabled={!selected} onClick={() => (setDelMsg(undefined), setConfirmDel(users.find((u) => u.id === selected) ?? null))}>
          {labels.delete}
        </Button>
      </ActionBar>
      <Dialog open={!!confirmDel} onOpenChange={(_, d) => !d.open && setConfirmDel(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{labels.delete}</DialogTitle>
            <DialogContent>
              {delMsg && (
                <MessageBar intent="error" style={{ marginBottom: 8 }}>
                  <MessageBarBody>{delMsg}</MessageBarBody>
                </MessageBar>
              )}
              {labels.deleteConfirm.replace("{name}", confirmDel ? `${confirmDel.name} (${confirmDel.email})` : "")}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDel(null)}>{labels.cancel}</Button>
              <Button appearance="primary" disabled={busy} onClick={remove}>
                {labels.delete}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <PageContent>
        {info && (
          <MessageBar intent={info.intent} style={{ marginBottom: 12 }}>
            <MessageBarBody>{info.text}</MessageBarBody>
          </MessageBar>
        )}
        <div className={s.card}>
          {/* šířka sloupců podle obsahu; na úzké obrazovce se karta posouvá do strany (pevné rozvržení dávalo texty přes sebe) */}
          <Table size="small" style={{ tableLayout: "auto", minWidth: 640 }}>
            <TableHeader>
              <TableRow>
                <TableHeaderCell>{labels.name}</TableHeaderCell>
                <TableHeaderCell>{labels.email}</TableHeaderCell>
                <TableHeaderCell>{labels.companies}</TableHeaderCell>
                <TableHeaderCell style={{ textAlign: "center" }}>{labels.active}</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow
                  key={u.id}
                  className={s.row}
                  aria-selected={selected === u.id}
                  style={selected === u.id ? { background: tokens.colorNeutralBackground1Selected } : undefined}
                  // klik na řádek = výběr (Smazat) a rovnou detail uživatele
                  onClick={() => (setSelected(u.id), open(u))}
                  onKeyDown={(e) => e.key === "Enter" && open(u)}
                  tabIndex={0}
                >
                  <TableCell>
                    {/* jméno jako odkaz (stejně jako v ostatních seznamech); otevírá klik na řádek */}
                    <span style={{ fontWeight: 600, color: tokens.colorBrandForegroundLink }}>{u.name}</span>
                  </TableCell>
                  <TableCell style={{ whiteSpace: "nowrap" }}>{u.email}</TableCell>
                  <TableCell>
                    {u.superUser ? (
                      <Badge appearance="tint" color="brand">
                        {labels.superUser}
                      </Badge>
                    ) : (
                      u.companyCodes
                    )}
                  </TableCell>
                  <TableCell style={{ textAlign: "center" }}>
                    {u.invited ? (
                      <Badge appearance="tint" color="warning">
                        {labels.invited}
                      </Badge>
                    ) : u.active ? (
                      "✓"
                    ) : (
                      ""
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageContent>

      <Drawer type="overlay" position="end" size="medium" open={!!edit} onOpenChange={(_, d) => !d.open && setEdit(null)}>
        {edit && (
          <>
            <DrawerHeader>
              <DrawerHeaderTitle action={<Button appearance="subtle" aria-label={labels.close} icon={<Dismiss24Regular />} onClick={() => setEdit(null)} />}>
                {edit.id ? `${edit.firstName} ${edit.lastName}`.trim() : `${labels.new} · ${labels.user}`}
              </DrawerHeaderTitle>
            </DrawerHeader>
            <DrawerBody>
              <div className={s.form}>
                {message && (
                  <MessageBar intent="error">
                    <MessageBarBody>{message}</MessageBarBody>
                  </MessageBar>
                )}
                <div className={s.section}>{labels.general}</div>
                <Field label={labels.firstName} required validationMessage={errors.firstName}>
                  <Input value={edit.firstName} autoComplete="given-name" onChange={(_, d) => setEdit({ ...edit, firstName: d.value })} />
                </Field>
                <Field label={labels.lastName} required validationMessage={errors.lastName}>
                  <Input value={edit.lastName} autoComplete="family-name" onChange={(_, d) => setEdit({ ...edit, lastName: d.value })} />
                </Field>
                <Field label={labels.email} required validationMessage={errors.email}>
                  <Input type="email" autoComplete="username" value={edit.email} onChange={(_, d) => setEdit({ ...edit, email: d.value })} />
                </Field>
                <Field label={labels.lang}>
                  <Dropdown
                    value={edit.lang === "en" ? "English" : "Čeština"}
                    selectedOptions={[edit.lang]}
                    onOptionSelect={(_, d) => setEdit({ ...edit, lang: d.optionValue ?? "cs" })}
                  >
                    <Option value="cs">Čeština</Option>
                    <Option value="en">English</Option>
                  </Dropdown>
                </Field>
                <Switch label={labels.active} checked={edit.active} onChange={(_, d) => setEdit({ ...edit, active: d.checked })} />
                <Field
                  label={edit.id ? labels.password : labels.newPassword}
                  hint={!edit.id ? labels.sendInviteHint : labels.passwordHelp}
                  validationMessage={errors.password}
                >
                  <Input type="password" autoComplete="new-password" value={edit.password ?? ""} onChange={(_, d) => setEdit({ ...edit, password: d.value })} />
                </Field>

                {canSuper && (
                  <Switch label={labels.superUser} checked={edit.superUser} onChange={(_, d) => setEdit({ ...edit, superUser: d.checked })} />
                )}

                {!edit.superUser && (
                  <>
                    <div className={s.section}>{labels.userCompanies}</div>
                    {/* přidělené firmy jako malá tabulka: firma, správce firmy, role; další se přidá výběrem */}
                    {edit.companies.length ? (
                      <table className={s.ctable}>
                        <thead>
                          <tr>
                            <th className={s.cth}>{labels.companies}</th>
                            <th className={s.cth}>{labels.companyAdmin}</th>
                            <th className={s.cth}>{labels.roles}</th>
                            <th className={s.cth} />
                          </tr>
                        </thead>
                        <tbody>
                          {companies
                            .filter((c) => assignment(c.id))
                            .map((c) => {
                              const a = assignment(c.id)!;
                              const names = roles.filter((r) => a.roleIds.includes(r.id)).map((r) => r.label);
                              return (
                                <tr key={c.id}>
                                  <td className={s.ctd}>{c.label}</td>
                                  <td className={s.ctd}>
                                    <Switch aria-label={labels.companyAdmin} checked={a.admin} onChange={(_, d) => setAssignment(c.id, { ...a, admin: d.checked })} />
                                  </td>
                                  <td className={s.ctd}>
                                    {a.admin ? (
                                      <Text size={200}>—</Text>
                                    ) : (
                                      <Dropdown
                                        className={s.roleDrop}
                                        size="small"
                                        multiselect
                                        aria-label={labels.roles}
                                        placeholder={labels.rolesNone}
                                        value={names.join(", ")}
                                        selectedOptions={a.roleIds}
                                        onOptionSelect={(_, d) => setAssignment(c.id, { ...a, roleIds: d.selectedOptions })}
                                      >
                                        {roles.map((r) => (
                                          <Option key={r.id} value={r.id}>
                                            {r.label}
                                          </Option>
                                        ))}
                                      </Dropdown>
                                    )}
                                  </td>
                                  <td className={s.ctd}>
                                    <Button size="small" appearance="subtle" icon={<Delete24Regular />} title={labels.companyRemove} aria-label={labels.companyRemove} onClick={() => setAssignment(c.id, null)} />
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    ) : (
                      <Text size={200}>{labels.companyNone}</Text>
                    )}
                    {companies.some((c) => !assignment(c.id)) && (
                      <div className={s.cadd}>
                        <Dropdown
                          size="small"
                          placeholder={`${labels.companyAdd}…`}
                          value=""
                          selectedOptions={[]}
                          aria-label={labels.companyAdd}
                          onOptionSelect={(_, d) => d.optionValue && setAssignment(d.optionValue, { companyId: d.optionValue, admin: false, roleIds: [] })}
                        >
                          {companies
                            .filter((c) => !assignment(c.id))
                            .map((c) => (
                              <Option key={c.id} value={c.id}>
                                {c.label}
                              </Option>
                            ))}
                        </Dropdown>
                      </div>
                    )}
                  </>
                )}
              </div>
            </DrawerBody>
            <DrawerFooter style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
              {/* pozvánka a reset hesla v samostatném řádku — na mobilu se tlačítka nerozsypou */}
              {edit.id && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {users.find((u) => u.id === edit.id)?.invited && (
                    <Button disabled={busy} onClick={() => setConfirmInvite("again")}>
                      {labels.inviteAgain}
                    </Button>
                  )}
                  <Button disabled={busy} onClick={() => setConfirmReset(true)}>
                    {labels.resetPassword}
                  </Button>
                </div>
              )}
              <div style={{ display: "flex", gap: 8 }}>
                <Button onClick={() => setEdit(null)}>{labels.cancel}</Button>
                <span style={{ flex: 1 }} />
                <Button appearance="primary" disabled={busy} onClick={save}>
                  {labels.save}
                </Button>
              </div>
            </DrawerFooter>
          </>
        )}
      </Drawer>
      <Dialog open={!!confirmInvite} onOpenChange={(_, d) => !d.open && setConfirmInvite(null)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{labels.sendInvite}</DialogTitle>
            <DialogContent>{labels.inviteConfirm.replace("{name}", edit ? `${edit.firstName} ${edit.lastName}`.trim() : "").replace("{email}", edit?.email.trim() ?? "")}</DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmInvite(null)}>{labels.inviteNo}</Button>
              <Button appearance="primary" disabled={busy} onClick={() => (confirmInvite === "again" ? sendMail("invite") : doSave())}>
                {labels.inviteYes}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
      <Dialog open={confirmReset} onOpenChange={(_, d) => !d.open && setConfirmReset(false)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{labels.resetPassword}</DialogTitle>
            <DialogContent>{labels.resetConfirm.replace("{name}", edit ? `${edit.firstName} ${edit.lastName} (${edit.email})`.trim() : "")}</DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmReset(false)}>{labels.cancel}</Button>
              <Button appearance="primary" disabled={busy} onClick={() => sendMail("reset")}>
                {labels.resetPassword}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </>
  );
}
