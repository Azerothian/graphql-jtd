import logger from "./utils/logger";
import {
  buildImplementationsMap,
  createLazyCurrentObject,
  getInterfaceImplementationNames,
  LazyCurrentObject,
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
import { IJtd, IJtdDict, IJtdMetadata, IJtdMin, IJtdMinDict, IJtdMinMetadata, JtdMinType, JtdType } from "@azerothian/jtd-types";
import { GraphQLSchemaNormalizedConfig } from "graphql/type/schema";

import { generateJDTMinFromSchema as gjmfs } from "./min";

/** Metadata this library writes, on top of `IJtdMetadata`. */
export interface GraphQLJtdMetadata extends IJtdMetadata {
  /** `true` on interface definitions. */
  interface?: boolean;
  /** `true` on union definitions. */
  union?: boolean;
  /** On interface definitions: the object types that implement it. */
  implementations?: string[];
}

/** Minified metadata this library writes, on top of `IJtdMinMetadata`. */
export interface GraphQLJtdMinMetadata extends IJtdMinMetadata {
  /** `true` on interface definitions. */
  if?: boolean;
  /** `true` on union definitions. */
  un?: boolean;
  /** On interface definitions: the object types that implement it. */
  im?: string[];
}

/** Root metadata: the names of the root operation types. */
export interface JtdRootMetadata {
  mutation?: string;
  query?: string;
  subscription?: string;
}

/** The full-form document. */
export interface JtdRootDocument {
  metadata: JtdRootMetadata;
  /** Every non-root object, input object, interface, union and enum, by name. */
  definitions: IJtdDict<GraphQLJtdMetadata>;
  /** The root operation types, by name. */
  optionalProperties: IJtdDict<GraphQLJtdMetadata>;
}

/** The minified document. */
export interface JtdMinRootDocument {
  md: JtdRootMetadata;
  /** Every non-root object, input object, interface, union and enum, by name. */
  def: IJtdMinDict<GraphQLJtdMinMetadata>;
  /** The root operation types, by name. */
  p: IJtdMinDict<GraphQLJtdMinMetadata>;
}

type CustomScalarResolver = NonNullable<generateJTDOptions["customScalarResolver"]>;
type ScalarPostProcessor = NonNullable<generateJTDOptions["scalarPostProcessor"]>;

function buildScalarDef(
  type: GraphQLScalarType,
  nullable: boolean,
  name: string,
  currentObject: JtdCurrentObject | undefined,
  customScalarResolver: CustomScalarResolver | undefined
): IJtd {
  switch (type.name) {
    case "String":
      return { type: JtdType.STRING, nullable };
    case "ID":
      return { type: JtdType.STRING, metadata: { id: true }, nullable };
    case "Int":
      return { type: JtdType.INT32, nullable };
    case "Boolean":
      return { type: JtdType.BOOLEAN, nullable };
    case "Float":
      return { type: JtdType.FLOAT32, nullable };
    default: {
      const customScalarType = customScalarResolver?.(name, type, currentObject!);
      if (customScalarType) {
        return { type: customScalarType, nullable };
      }
      if (logger.err.enabled) {
        logger.err(`no scalar type found for ${type.name}`);
      }
      return { type: JtdType.UNKNOWN, nullable };
    }
  }
}

function buildTypeDef(
  fieldType: GraphQLType,
  name: string,
  currentObject: JtdCurrentObject | undefined,
  customScalarResolver: CustomScalarResolver | undefined
): IJtd {
  const required = fieldType instanceof GraphQLNonNull;
  const nullable = !required;
  const inner = required ? fieldType.ofType : fieldType;
  if (inner instanceof GraphQLList) {
    return {
      elements: buildTypeDef(inner.ofType, name, currentObject, customScalarResolver),
      nullable,
    };
  }
  if (inner instanceof GraphQLScalarType) {
    return buildScalarDef(inner, nullable, name, currentObject, customScalarResolver);
  }
  return { ref: inner.name, nullable };
}

function createTypeWithPostProcessor(
  fieldType: GraphQLType,
  name: string,
  currentObject: JtdCurrentObject,
  customScalarResolver: CustomScalarResolver | undefined,
  scalarPostProcessor: ScalarPostProcessor
): IJtd {
  const required = fieldType instanceof GraphQLNonNull;
  const nullable = !required;
  const inner = required ? fieldType.ofType : fieldType;

  let typeDef: IJtd;
  let namedType: GraphQLNamedType;
  let isScalar: boolean;

  if (inner instanceof GraphQLList) {
    let t: GraphQLType = inner.ofType;
    while (t instanceof GraphQLNonNull || t instanceof GraphQLList) {
      t = t.ofType;
    }
    namedType = t;
    isScalar = t instanceof GraphQLScalarType;
    typeDef = {
      elements: buildTypeDef(inner.ofType, name, currentObject, customScalarResolver),
      nullable,
    };
  } else if (inner instanceof GraphQLScalarType) {
    typeDef = buildScalarDef(inner, nullable, name, currentObject, customScalarResolver);
    namedType = inner;
    isScalar = true;
  } else {
    typeDef = { ref: inner.name, nullable };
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
): IJtdDict {
  const result: IJtdDict = {};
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

export function createArguments(argMap: GraphQLFieldConfigArgumentMap | undefined, currentObject: JtdCurrentObject, options?: generateJTDOptions): IJtdDict | undefined {
  if (argMap) {
    const keys = Object.keys(argMap);
    if (keys.length > 0) {
      const customScalarResolver = options?.customScalarResolver;
      const scalarPostProcessor = options?.scalarPostProcessor;
      const result: IJtdDict = {};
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

/** The object types that implement an interface, in schema order. */
export function getImplementations(iface: GraphQLInterfaceType, schemaConfig: GraphQLSchemaNormalizedConfig) {
  const result: string[] = [];
  const types = schemaConfig.types;
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    if (t instanceof GraphQLObjectType && t.getInterfaces().includes(iface)) {
      result.push(t.name);
    }
  }
  return result;
}

function objectMapper(
  obj: ObjectLikeType,
  isInputObject: boolean,
  isRoot: boolean,
  implementations: string[] | undefined,
  customScalarResolver: CustomScalarResolver | undefined,
  scalarPostProcessor: ScalarPostProcessor | undefined
): IJtd<GraphQLJtdMetadata> {
  const currentObject =
    customScalarResolver !== undefined || scalarPostProcessor !== undefined
      ? createLazyCurrentObject(obj)
      : undefined;

  const metadata: GraphQLJtdMetadata = {
    name: obj.name,
  };
  if (isRoot) {
    metadata.rootElement = true;
  }
  if (implementations !== undefined) {
    metadata.interface = true;
    metadata.implementations = implementations;
  }

  const properties: IJtdDict = {};
  const optionalProperties: IJtdDict = {};

  if (isInputObject) {
    const fields = (obj as GraphQLInputObjectType).getFields();
    const fieldNames = Object.keys(fields);
    if (scalarPostProcessor === undefined) {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        const typeDef = buildTypeDef(fields[fieldName].type, fieldName, currentObject, customScalarResolver);
        if (!typeDef.nullable) {
          properties[fieldName] = typeDef;
        } else {
          optionalProperties[fieldName] = typeDef;
        }
      }
    } else {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        const typeDef = createTypeWithPostProcessor(fields[fieldName].type, fieldName, currentObject!, customScalarResolver, scalarPostProcessor);
        if (!typeDef.nullable) {
          properties[fieldName] = typeDef;
        } else {
          optionalProperties[fieldName] = typeDef;
        }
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
          typeDef.arguments = createArgumentsFromList(field.args, currentObject, customScalarResolver, undefined);
        }
        if (!typeDef.nullable) {
          properties[fieldName] = typeDef;
        } else {
          optionalProperties[fieldName] = typeDef;
        }
      }
    } else {
      for (let i = 0; i < fieldNames.length; i++) {
        const fieldName = fieldNames[i];
        const field = fields[fieldName];
        const typeDef = createTypeWithPostProcessor(field.type, fieldName, currentObject!, customScalarResolver, scalarPostProcessor);
        if (field.args.length > 0) {
          typeDef.arguments = createArgumentsFromList(field.args, currentObject, customScalarResolver, scalarPostProcessor);
        }
        if (!typeDef.nullable) {
          properties[fieldName] = typeDef;
        } else {
          optionalProperties[fieldName] = typeDef;
        }
      }
    }
  }

  return {
    metadata,
    properties,
    optionalProperties,
  };
}

function unionMapper(union: GraphQLUnionType): IJtd<GraphQLJtdMetadata> {
  const mapping: IJtdDict = {};
  const memberTypes = union.getTypes();
  for (let i = 0; i < memberTypes.length; i++) {
    const name = memberTypes[i].name;
    mapping[name] = { ref: name };
  }
  return {
    metadata: {
      name: union.name,
      union: true,
    },
    discriminator: "__typename",
    mapping,
  };
}

function enumMapper(enumType: GraphQLEnumType): IJtd<GraphQLJtdMetadata> {
  const values = enumType.getValues();
  const names = new Array<string>(values.length);
  for (let i = 0; i < values.length; i++) {
    names[i] = values[i].name;
  }
  return {
    metadata: {
      name: enumType.name,
    },
    enum: names,
  };
}

/** Maps every input object, object, interface, union and enum, in that order, skipping introspection types. */
export function createTypes(schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDOptions) {
  const { inputObjects, objects, interfaces, unions, enums } = partitionTypes(schemaConfig.types);
  const customScalarResolver = options?.customScalarResolver;
  const scalarPostProcessor = options?.scalarPostProcessor;
  const query = schemaConfig.query;
  const mutation = schemaConfig.mutation;
  const subscription = schemaConfig.subscription;
  const implMap = interfaces.length > 0 ? buildImplementationsMap(objects) : undefined;

  const total = inputObjects.length + objects.length + interfaces.length + unions.length + enums.length;
  const result = new Array<IJtd<GraphQLJtdMetadata>>(total);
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

export function generateJTDFromTypes(types: IJtd<GraphQLJtdMetadata>[], metadata: JtdRootMetadata = {}): JtdRootDocument {
  const definitions: IJtdDict<GraphQLJtdMetadata> = {};
  const optionalProperties: IJtdDict<GraphQLJtdMetadata> = {};
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const md = t.metadata;
    if (md?.name) {
      if (md.rootElement) {
        optionalProperties[md.name] = t;
      } else {
        definitions[md.name] = t;
      }
    }
  }
  return {
    metadata,
    definitions,
    optionalProperties,
  };
}

/** The names of the schema's root operation types. */
export function getRootMetadata(schemaConfig: GraphQLSchemaNormalizedConfig): JtdRootMetadata {
  return {
    mutation: schemaConfig.mutation?.name,
    query: schemaConfig.query?.name,
    subscription: schemaConfig.subscription?.name,
  };
}

export function generateJDTFromSchema(schema: GraphQLSchema, options?: generateJTDOptions): JtdRootDocument {
  const query = schema.getQueryType();
  const mutation = schema.getMutationType();
  const subscription = schema.getSubscriptionType();
  const { inputObjects, objects, interfaces, unions, enums } = partitionTypeMap(schema.getTypeMap());
  const customScalarResolver = options?.customScalarResolver;
  const scalarPostProcessor = options?.scalarPostProcessor;

  const definitions: IJtdDict<GraphQLJtdMetadata> = {};
  const optionalProperties: IJtdDict<GraphQLJtdMetadata> = {};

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
    metadata: {
      mutation: mutation?.name,
      query: query?.name,
      subscription: subscription?.name,
    },
    definitions,
    optionalProperties,
  };
}

export const generateJDTMinFromSchema = gjmfs;

export interface JtdCurrentObject extends LazyCurrentObject {}

/**
 * `fieldType` is the field's named type, with every non-null and list wrapper removed.
 */
export type generateJTDOptions = {
  customScalarResolver?: (fieldName: string, fieldType: GraphQLNamedType, currentObject: JtdCurrentObject) => JtdType | undefined;
  scalarPostProcessor?: (typeDef: IJtd, fieldName: string, fieldType: GraphQLNamedType, currentObject: JtdCurrentObject, isScalarType: boolean) => IJtd | undefined;
};

/**
 * `fieldType` is the field's named type, with every non-null and list wrapper removed.
 */
export type generateJTDMinOptions = {
  customScalarResolver?: (fieldName: string, fieldType: GraphQLNamedType, currentObject: JtdCurrentObject) => JtdMinType | undefined;
  scalarPostProcessor?: (typeDef: IJtdMin, fieldName: string, fieldType: GraphQLNamedType, currentObject: JtdCurrentObject, isScalarType: boolean) => IJtdMin | undefined;
};
