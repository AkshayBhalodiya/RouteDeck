import { SchemaOptions } from 'mongoose';

export const baseSchemaOptions: SchemaOptions = {
  timestamps: true,
  versionKey: false,
  toJSON: {
    virtuals: true,
    transform: (_doc: any, ret: any) => {
      if (ret._id !== undefined) {
        ret.id = ret._id;
        delete ret._id;
      }
      return ret;
    },
  },
  toObject: {
    virtuals: true,
    transform: (_doc: any, ret: any) => {
      if (ret._id !== undefined) {
        ret.id = ret._id;
        delete ret._id;
      }
      return ret;
    },
  },
};
