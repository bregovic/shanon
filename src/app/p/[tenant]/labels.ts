/** Texty aplikace Portál pro klientské komponenty (labely @INT:App…). */
const KEYS = [
  "AppTitle", "AppEmployee", "AppVendor", "AppPersonalNum", "AppPassword", "AppSignIn", "AppEmail", "AppSendLink", "AppLinkSent",
  "AppLinkInvalid", "AppVendorHint", "AppEmployeeHint", "AppCompany", "AppSignOut", "AppAgenda", "AppTakePhoto", "AppChooseFile",
  "AppNote", "AppNotePlaceholder", "AppSend", "AppSending", "AppSent", "AppSentDoc", "AppAnother", "AppEditPhoto", "AppRotate",
  "AppEnhance", "AppStraighten", "AppReset", "AppDone", "AppRemove", "AppCornersHint", "AppSetPassword", "AppNewPassword",
  "AppRepeatPassword", "AppPasswordMismatch", "AppPasswordShortHint", "AppSave", "AppLinkExpired", "AppNoAgenda", "AppInstall",
  "AppInstallIos", "AppInstalled", "AppFiles", "AppProcessing", "AppError", "AppHello", "AppPaidBy", "AppPaidByMe", "AppPaidByCompany",
  "AppAsset", "AppAssetNone", "AppWorkDate", "AppWorkDone", "AppHours", "AppMaterial", "AppAmount", "AppPhotos", "AppWorkSent", "AppWorkMissing",
  "AppRequestKind", "AppDateFrom", "AppDateTo", "AppHoursPerDay", "AppVacationLeft", "AppRequestSent", "AppRequestMissing", "AppAttachOptional",
  "AppAttMissing", "AppAttSent", "AppAttHint", "AppAttMonth", "AppAttWhat",
  "AppRegister", "AppRegisterTitle", "AppRegisterHint", "AppRegWorker", "AppRegVendor", "AppFirstName", "AppLastName", "AppPhone", "AppRegNo",
  "AppRegNoHint", "AppCompanyName", "AppStreet", "AppCity", "AppZip", "AppBankAccount", "AppBankAccountHint", "AppRegSent", "AppRegMissing", "AppRegRate", "AppBack",
  "AppHome", "AppLogin", "AppNoPasswordHint", "AppTileDoc", "AppTileCalendar", "AppPayment", "AppPayMe", "AppPayLater", "AppArrival", "AppDeparture", "AppActivity", "AppWhere",
  "AppReason", "AppAbsenceSent", "AppCalTotal", "AppCalPlanned", "AppCalWrite", "AppCalEmpty", "AppWeekdays",
  "AppTileMyDocs", "AppMyDocsEmpty", "AppMyDocsHint", "AppDocReceived", "AppDocReview", "AppDocDone", "AppDocPaid", "AppDocRejected",
  "AppDocCancelled", "AppDocReason", "AppRefresh",
  "AppCode", "AppCodeHint", "AppCodeSignIn", "AppCodeInvalid", "AppEvent", "AppExpenseAmount", "AppExpenseWhat", "AppExpenseFor", "AppExpenseForAll",
  "AppExpenseForSome", "AppExpenseMissing", "AppExpenseNobody", "AppExpenseSent", "AppExpenseKind", "AppExpenseReceipt", "AppExpenseCar", "AppCarRoute", "AppCarKm", "AppCarConsumption", "AppCarConsumptionHint", "AppCarAmount", "AppCarRates", "AppCarMissing", "AppCarSent", "AppEventInstall", "AppRefundAccount", "AppRefundAccountHint", "AppAccountSaved",
] as const;

export type PortalLabels = Record<(typeof KEYS)[number], string>;

export const portalLabels = (t: (r: string) => string): PortalLabels => Object.fromEntries(KEYS.map((k) => [k, t(`@INT:${k}`)])) as PortalLabels;
