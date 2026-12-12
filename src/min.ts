import logger from "./utils/logger";
import {
  buildImplementationsMap,
  createLazyCurrentObject,
  getInterfaceImplementationNames,
  ObjectLikeType,
  partitionTypeMap,
  partitionTypes,
} from "./utils/schema";
import {
  GraphQLArgument,
  GraphQLEnumType,
  GraphQLFieldConfigArgumentMap,
  GraphQLFieldMap,
  GraphQLInputObjectType,
  GraphQLInterfaceType,
  GraphQLList,
  GraphQLNamedType,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  GraphQLType,
  GraphQLUnionType,
} from "graphql";
import { IJtdMin, IJtdMinDict, JtdMinType } from "@azerothian/jtd-types";
import { GraphQLSchemaNormalizedConfig } from "graphql/type/schema";
import type {
  GraphQLJtdMinMetadata,
  JtdCurrentObject,
  JtdMinRootDocument,
  JtdRootMetadata,
  generateJTDMinOptions,
} from ".";

type CustomScalarResolver = NonNullable<generateJTDMinOptions["customScalarResolver"]>;
type ScalarPostProcessor = NonNullable<generateJTDMinOptions["scalarPostProcessor"]>;

function buildScalarDef(
  type: GraphQLScalarType,
  required: boolean,
  name: string,
  currentObject: JtdCurrentObject | undefined,
  customScalarResolver: CustomScalarResolver | undefined
): IJtdMin {
  switch (type.name) {
    case "String":
      return required ? { t: JtdMinType.STRING, rq: true } : { t: JtdMinType.STRING };
    case "ID":
      return required ? { t: JtdMinType.STRING, md: { id: true }, rq: true } : { t: JtdMinType.STRING, md: { id: true } };
    case "Int":
      return required ? { t: JtdMinType.INT32, rq: true } : { t: JtdMinType.INT32 };
    case "Boolean":
      return required ? { t: JtdMinType.BOOLEAN, rq: true } : { t: JtdMinType.BOOLEAN };
    case "Float":
      return required ? { t: JtdMinType.FLOAT32, rq: true } : { t: JtdMinType.FLOAT32 };
    default: {
      const customScalarType = customScalarResolver?.(name, type, currentObject!);
      if (customScalarType) {
        return required ? { t: customScalarType, rq: true } : { t: customScalarType };
      }
      if (logger.err.enabled) {
        logger.err(`no scalar type found for ${type.name}`);
      }
      return required ? { t: JtdMinType.UNKNOWN, rq: true } : { t: JtdMinType.UNKNOWN };
    }
  }
}

function buildTypeDef(
  fieldType: GraphQLType,
  name: string,
  currentObject: JtdCurrentObject | undefined,
  customScalarResolver: CustomScalarResolver | undefined
): IJtdMin {
  const required = fieldType instanceof GraphQLNonNull;
  const inner = required ? fieldType.ofType : fieldType;
  if (inner instanceof GraphQLList) {
    const el = buildTypeDef(inner.ofType, name, currentObject, customScalarResolver);
    return required ? { el, rq: true } : { el };
  }
  if (inner instanceof GraphQLScalarType) {
    return buildScalarDef(inner, required, name, currentObject, customScalarResolver);
  }
  return required ? { ref: inner.name, rq: true } : { ref: inner.name };
}

function createTypeWithPostProcessor(
  fieldType: GraphQLType,
  name: string,
  currentObject: JtdCurrentObject,
  customScalarResolver: CustomScalarResolver | undefined,
  scalarPostProcessor: ScalarPostProcessor
): IJtdMin {
  const required = fieldType instanceof GraphQLNonNull;
  const inner = required ? fieldType.ofType : fieldType;

  let typeDef: IJtdMin;
  let namedType: GraphQLNamedType;
  let isScalar: boolean;

  if (inner instanceof GraphQLList) {
    let t: GraphQLType = inner.ofType;
    while (t instanceof GraphQLNonNull || t instanceof GraphQLList) {
      t = t.ofType;
    }
    namedType = t;
    isScalar = t instanceof GraphQLScalarType;
    const el = buildTypeDef(inner.ofType, name, currentObject, customScalarResolver);
    typeDef = required ? { el, rq: true } : { el };
  } else if (inner instanceof GraphQLScalarType) {
    typeDef = buildScalarDef(inner, required, name, currentObject, customScalarResolver);
    namedType = inner;
    isScalar = true;
  } else {
    typeDef = required ? { ref: inner.name, rq: true } : { ref: inner.name };
    namedType = inner;
    isScalar = false;
  }

  const tmpDef = scalarPostProcessor(typeDef, name, namedType, currentObject, isScalar);
  return tmpDef || typeDef;
}

function createArgumentsFromList(
  args: ReadonlyArray<GraphQLArgument>,
  currentObject: JtdCurrentObject | undefined,
  customScalarResolver: CustomScalarResolver | undefined,
  scalarPostProcessor: ScalarPostProcessor | undefined
): IJtdMinDict {
  const result: IJtdMinDict = {};
  if (scalarPostProcessor === undefined) {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      result[arg.name] = buildTypeDef(arg.type, arg.name, currentObject, customScalarResolver);
    }
  } else {
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      result[arg.name] = createTypeWithPostProcessor(arg.type, arg.name, currentObject!, customScalarResolver, scalarPostProcessor);
    }
  }
  return result;
}

export function createArguments(argMap: GraphQLFieldConfigArgumentMap | undefined, currentObject: JtdCurrentObject, options?: generateJTDMinOptions): IJtdMinDict | undefined {
  if (argMap) {
    const keys = Object.keys(argMap);
    if (keys.length > 0) {
      const customScalarResolver = options?.customScalarResolver;
      const scalarPostProcessor = options?.scalarPostProcessor;
      const result: IJtdMinDict = {};
      if (scalarPostProcessor === undefined) {
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          result[k] = buildTypeDef(argMap[k].type, k, currentObject, customScalarResolver);
        }
      } else {
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          result[k] = createTypeWithPostProcessor(argMap[k].type, k, currentObject, customScalarResolver, scalarPostProcessor);
        }
      }
      return result;
    }
  }
  return undefined;
}

function objectMapper(
  obj: ObjectLikeType,
  isInputObject: boolean,
  isRoot: boolean,
  implementations: string[] | undefined,
  customScalarResolver: CustomScalarResolver | undefined,
  scalarPostProcessor: ScalarPostProcessor | undefined
): IJtdMin<GraphQLJtdMinMetadata> {
  const currentObject =
    customScalarResolver !== undefined || scalarPostProcessor !== undefined
      ? createLazyCurrentObject(obj)
      : undefined;

  const metadata: GraphQLJtdMinMetadata = {
    n: obj.name,
  };
  if (isRoot) {
    metadata.re = true;
  }
  if (implementations !== undefined) {
    metadata.if = true;
    metadata.im = implementations;
  }

  const p: IJtdMinDict = {};

  if (isInputObject) {
    const fields = (obj as GraphQLInputObjectType).getFields();
    const fieldNames = Object.keys(fields);
    if (scalarPostProcessor === undefined) {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        p[fieldName] = buildTypeDef(fields[fieldName].type, fieldName, currentObject, customScalarResolver);
      }
    } else {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        p[fieldName] = createTypeWithPostProcessor(fields[fieldName].type, fieldName, currentObject!, customScalarResolver, scalarPostProcessor);
      }
    }
  } else {
    const fields = (obj as GraphQLObjectType | GraphQLInterfaceType).getFields() as GraphQLFieldMap<any, any>;
    const fieldNames = Object.keys(fields);
    if (scalarPostProcessor === undefined) {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        const field = fields[fieldName];
        const typeDef = buildTypeDef(field.type, fieldName, currentObject, customScalarResolver);
        if (field.args.length > 0) {
          typeDef.args = createArgumentsFromList(field.args, currentObject, customScalarResolver, undefined);
        }
        p[fieldName] = typeDef;
      }
    } else {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        const field = fields[fieldName];
        const typeDef = createTypeWithPostProcessor(field.type, fieldName, currentObject!, customScalarResolver, scalarPostProcessor);
        if (field.args.length > 0) {
          typeDef.args = createArgumentsFromList(field.args, currentObject, customScalarResolver, scalarPostProcessor);
        }
        p[fieldName] = typeDef;
      }
    }
  }

  return {
    md: metadata,
    p,
  };
}

function unionMapper(union: GraphQLUnionType): IJtdMin<GraphQLJtdMinMetadata> {
  const mp: IJtdMinDict = {};
  const memberTypes = union.getTypes();
  for (let i = 0; i < memberTypes.length; i++) {
    const name = memberTypes[i].name;
    mp[name] = { ref: name };
  }
  return {
    md: {
      n: union.name,
      un: true,
    },
    d: "__typename",
    mp,
  };
}

function enumMapper(enumType: GraphQLEnumType): IJtdMin<GraphQLJtdMinMetadata> {
  const values = enumType.getValues();
  const names = new Array<string>(values.length);
  for (let i = 0; i < values.length; i++) {
    names[i] = values[i].name;
  }
  return {
    md: {
      n: enumType.name,
    },
    em: names,
  };
}

/** Maps every input object, object, interface, union and enum, in that order, skipping introspection types. */
export function createTypes(schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDMinOptions) {
  const { inputObjects, objects, interfaces, unions, enums } = partitionTypes(schemaConfig.types);
  const customScalarResolver = options?.customScalarResolver;
  const scalarPostProcessor = options?.scalarPostProcessor;
  const query = schemaConfig.query;
  const mutation = schemaConfig.mutation;
  const subscription = schemaConfig.subscription;
  const implMap = interfaces.length > 0 ? buildImplementationsMap(objects) : undefined;

  const total = inputObjects.length + objects.length + interfaces.length + unions.length + enums.length;
  const result = new Array<IJtdMin<GraphQLJtdMinMetadata>>(total);
  let idx = 0;

  for (let i = 0; i < inputObjects.length; i++) {
    result[idx++] = objectMapper(inputObjects[i], true, false, undefined, customScalarResolver, scalarPostProcessor);
  }
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const isRoot = obj === query || obj === mutation || obj === subscription;
    result[idx++] = objectMapper(obj, false, isRoot, undefined, customScalarResolver, scalarPostProcessor);
  }
  for (let i = 0; i < interfaces.length; i++) {
    const iface = interfaces[i];
    result[idx++] = objectMapper(iface, false, false, implMap!.get(iface) ?? [], customScalarResolver, scalarPostProcessor);
  }
  for (let i = 0; i < unions.length; i++) {
    result[idx++] = unionMapper(unions[i]);
  }
  for (let i = 0; i < enums.length; i++) {
    result[idx++] = enumMapper(enums[i]);
  }

  return result;
}

export function generateJTDMinFromTypes(types: IJtdMin<GraphQLJtdMinMetadata>[], metadata: JtdRootMetadata = {}): JtdMinRootDocument {
  const definitions: IJtdMinDict<GraphQLJtdMinMetadata> = {};
  const optionalProperties: IJtdMinDict<GraphQLJtdMinMetadata> = {};
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const md = t.md;
    if (md?.n) {
      if (md.re) {
        optionalProperties[md.n] = t;
      } else {
        definitions[md.n] = t;
      }
    }
  }
  return {
    md: metadata,
    def: definitions,
    p: optionalProperties,
  };
}

export function generateJDTMinFromSchema(schema: GraphQLSchema, options?: generateJTDMinOptions): JtdMinRootDocument {
  const query = schema.getQueryType();
  const mutation = schema.getMutationType();
  const subscription = schema.getSubscriptionType();
  const { inputObjects, objects, interfaces, unions, enums } = partitionTypeMap(schema.getTypeMap());
  const customScalarResolver = options?.customScalarResolver;
  const scalarPostProcessor = options?.scalarPostProcessor;

  const definitions: IJtdMinDict<GraphQLJtdMinMetadata> = {};
  const optionalProperties: IJtdMinDict<GraphQLJtdMinMetadata> = {};

  for (let i = 0; i < inputObjects.length; i++) {
    const inputObj = inputObjects[i];
    definitions[inputObj.name] = objectMapper(inputObj, true, false, undefined, customScalarResolver, scalarPostProcessor);
  }
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const isRoot = obj === query || obj === mutation || obj === subscription;
    const mapped = objectMapper(obj, false, isRoot, undefined, customScalarResolver, scalarPostProcessor);
    if (isRoot) {
      optionalProperties[obj.name] = mapped;
    } else {
      definitions[obj.name] = mapped;
    }
  }
  for (let i = 0; i < interfaces.length; i++) {
    const iface = interfaces[i];
    definitions[iface.name] = objectMapper(
      iface,
      false,
      false,
      getInterfaceImplementationNames(schema, iface),
      customScalarResolver,
      scalarPostProcessor
    );
  }
  for (let i = 0; i < unions.length; i++) {
    const union = unions[i];
    definitions[union.name] = unionMapper(union);
  }
  for (let i = 0; i < enums.length; i++) {
    const enumType = enums[i];
    definitions[enumType.name] = enumMapper(enumType);
  }

  return {
    md: {
      mutation: mutation?.name,
      query: query?.name,
      subscription: subscription?.name,
    },
    def: definitions,
    p: optionalProperties,
  };
}
