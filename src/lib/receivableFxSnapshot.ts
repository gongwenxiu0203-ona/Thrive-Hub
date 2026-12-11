export function receivableFxSnapshot(row:{currency:string;invoiceAmount:number;exchangeRate:number},events:{metadata:string}[]):number|null{
 if(['CNY','RMB'].includes(row.currency.toUpperCase()))return null;
 for(const event of events){try{const m=JSON.parse(event.metadata);if(m.currency===row.currency&&m.amount===row.invoiceAmount&&typeof m.exchangeRate==='number'&&Number.isFinite(m.exchangeRate)&&m.exchangeRate>0&&m.exchangeRate!==1&&m.exchangeRate===row.exchangeRate)return m.exchangeRate;}catch{}}
 return null;
}
