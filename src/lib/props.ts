import { Property } from '@activepieces/pieces-framework';

export const fieldsProp = () =>
  Property.Json({
    displayName: 'Fields',
    description:
      'Structured fields of the record, for example {"supplier": "T12", "unit": "pcs"}. Use the same field names and value formats for Predict and Learn.',
    required: true,
    defaultValue: {},
  });

export const textProp = () =>
  Property.ShortText({
    displayName: 'Description',
    description: 'Optional short item text, for example the invoice line description. Do not put personal data here.',
    required: false,
  });

export const ITEM_ID_LINK =
  'Optional stable ID of the item, for example invoice-uuid:line. Send the same ID to Predict and Learn so Becda can count accepted suggestions.';

export const itemIdProp = () =>
  Property.ShortText({ displayName: 'Item ID', description: ITEM_ID_LINK, required: false });

export const codeProp = (description: string) =>
  Property.ShortText({ displayName: 'Code', description, required: true });

export const dateProp = () =>
  Property.ShortText({
    displayName: 'Date',
    description: 'Record date as YYYYMMDD or YYYY-MM-DD. Leave empty for today (UTC).',
    required: false,
  });
