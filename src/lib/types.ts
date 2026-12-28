/**
 * Tipos centralizados (CLAUDE.md): se importan siempre desde `@/lib/types`.
 *
 * Desde el 21-11-2026 este archivo es solo un barrel: cada dominio vive en
 * `src/lib/types/<dominio>.ts`. Un tipo nuevo va al archivo de su dominio; si
 * no calza en ninguno, a `platform.ts`. No agregues tipos aquí.
 */
export * from './types/amenities';
export * from './types/coco';
export * from './types/finance';
export * from './types/health';
export * from './types/maintenance';
export * from './types/marketing';
export * from './types/platform';
export * from './types/providers';
export * from './types/social';
export * from './types/supermarket';
export * from './types/training';
export * from './types/users';

export type ControlItem = {id:string;kind:'finance'|'agreement';ref:string;title:string;detail:string;deadline:string|null}
export type ControlEvent = {evidence?:ControlEvidence|null;item:string;revision:number;source:ControlItem;state:'active'|'closed'|'dismissed';note:string;deadline:string|null;created_at:string;actor:string}
export type ControlBoard = {assurance?:ControlAssurance;run?:ControlRun;offers?:ControlOffer[];checked_at:string;day:string;today:string;report:{extra?:ControlExtra;items:ControlItem[];expenses:number;verified:number;minutes:number;total:number;from:string};history:ControlEvent[]}
export type ControlOffer={id:string;item:string;provider:string;reference:string;price:number;installation:number;warranty:number;expires:string}
export type ControlContract={provider:string;reference:string;concept:string;starts:string;ends:string;monthly_limit:number}
export type ControlEvidence={verified?:Record<string,string>;selected:string;approval:string;receipt:string;invoice:string;amount:number;offer:ControlOffer}
export type ControlInsight={action:string;owner:string;count:number;method:string}
export type ControlSupplier={name:string;expenses:string[];contracts:string[];offers:string[];total:number}
export type ControlExtra={forecast?:ControlOutlook|null;suppliers:ControlSupplier[];bank:number;sample:number;matched:number;contracts:number;insights:Record<string,ControlInsight>;semantic:boolean}
export type ControlRun={finished:string;origin:string;checks:{overdue:number;dueSoon:number;ready:number;expired:number;issues:number}}

export type ControlOutlook={months:number;period:string;cost:number;bill:number;arrears:number;rate:number;scenarios:{name:string;percent:number;unpaid:number;net:number}[]}
export type ControlOverview={name:string;day:string;issues:number;overdue:number;gap:number|null;pending:boolean}
export type ControlAttempt={origin:string;started:string;outcome:string;step:number}
export type ControlDocument={kind:string;reference:string;digest:string;content:string}
export type ControlAssurance={forecast:ControlOutlook|null;portfolio:ControlOverview[];attempts:ControlAttempt[];documents:string[];contracts:string[]}
