import logger from "./utils/logger";
import {
  GraphQLFieldConfigArgumentMap,
  GraphQLInputObjectType,
  GraphQLInputObjectTypeConfig,
  GraphQLInterfaceType,
  GraphQLInterfaceTypeConfig,
  GraphQLObjectTypeConfig,
  GraphQLSchema,
  GraphQLObjectType,
  GraphQLNonNull,
  GraphQLNamedType,
  GraphQLType,
  GraphQLScalarType,
  GraphQLEnumType,
  GraphQLList,
  GraphQLUnionType,
  getNamedType,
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

type ObjectLikeType = GraphQLObjectType | GraphQLInputObjectType | GraphQLInterfaceType;

/** Wraps the named type's definition in `elements` for each list level, with `nullable` at every level. */
function wrap(fieldType: GraphQLType, namedDef: IJtd): IJtd {
  const required = fieldType instanceof GraphQLNonNull;
  const type: GraphQLType = required ? (fieldType as GraphQLNonNull<GraphQLType>).ofType : fieldType;
  const typeDef: IJtd = type instanceof GraphQLList ? { elements: wrap(type.ofType, namedDef) } : { ...namedDef };
  typeDef.nullable = !required;
  return typeDef;
}

function createType(fieldType: GraphQLType, name: string, currentObject: JtdCurrentObject, options?: generateJTDOptions) {
  const type = getNamedType(fieldType);
  const typeName = type.toString();
  let namedDef: IJtd;
  let isScaler = false;
  if (type instanceof GraphQLScalarType) {
    isScaler = true;
    switch (typeName) {
      case "Int":
        namedDef = { type: JtdType.INT32 };
        break;
      case "ID":
        namedDef = { type: JtdType.STRING, metadata: { id: true } };
        break;
      case "String":
        namedDef = { type: JtdType.STRING };
        break;
      case "Float":
        namedDef = { type: JtdType.FLOAT32 };
        break;
      case "Boolean":
        namedDef = { type: JtdType.BOOLEAN };
        break;
      default: {
        const customScalarType = options?.customScalarResolver?.(name, type, currentObject);
        if (customScalarType) {
          namedDef = { type: customScalarType };
        } else {
          namedDef = { type: JtdType.UNKNOWN };
          logger.err(`no scalar type found for ${typeName}`);
        }
        break;
      }
    }
  } else {
    // object, input object, interface, union or enum
    namedDef = { ref: type.name };
  }
  let typeDef = wrap(fieldType, namedDef);
  if (options?.scalarPostProcessor) {
    const tmpDef = options.scalarPostProcessor(typeDef, name, type, currentObject, isScaler);
    if (tmpDef) {
      typeDef = tmpDef;
    }
  }
  return typeDef;
}

export function createArguments(argMap: GraphQLFieldConfigArgumentMap | undefined, currentObject: JtdCurrentObject, options?: generateJTDOptions): IJtdDict | undefined {
  if (argMap) {
    const keys = Object.keys(argMap);
    if (keys.length > 0) {
      return keys.reduce((o, k) => {
        o[k] = createType(argMap[k].type, k, currentObject, options);
        return o;
      }, {} as IJtdDict);
    }
  }
  return undefined;
}

/** The object types that implement an interface, in schema order. */
export function getImplementations(iface: GraphQLInterfaceType, schemaConfig: GraphQLSchemaNormalizedConfig) {
  return schemaConfig.types
    .filter((t) => t instanceof GraphQLObjectType && t.getInterfaces().includes(iface))
    .map((t) => t.name);
}

function objectMapper(obj: ObjectLikeType, schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDOptions) {
  const objectConfig = obj.toConfig();
  const objType = obj[Symbol.toStringTag];
  const currentObject = {
    type: objType,
    data: objectConfig,
  };
  const metadata: GraphQLJtdMetadata = {
    name: objectConfig.name,
  };
  if (obj === schemaConfig.query || obj === schemaConfig.mutation || obj === schemaConfig.subscription) {
    metadata.rootElement = true;
  }
  if (obj instanceof GraphQLInterfaceType) {
    metadata.interface = true;
    metadata.implementations = getImplementations(obj, schemaConfig);
  }
  const fields = objectConfig.fields as GraphQLObjectTypeConfig<any, any>["fields"] | GraphQLInputObjectTypeConfig["fields"];
  return Object.keys(fields).reduce(
    (o, k) => {
      const field = (fields as any)[k];
      const typeDef = createType(field.type, k, currentObject, options);
      if (!(obj instanceof GraphQLInputObjectType)) {
        typeDef.arguments = createArguments(field.args, currentObject, options);
      }
      if (!typeDef.nullable) {
        if (!o.properties) {
          o.properties = {};
        }
        o.properties[k] = typeDef;
      } else {
        if (!o.optionalProperties) {
          o.optionalProperties = {};
        }
        o.optionalProperties[k] = typeDef;
      }
      return o;
    },
    {
      metadata,
      properties: {},
      optionalProperties: {},
    } as IJtd<GraphQLJtdMetadata>
  );
}

function unionMapper(union: GraphQLUnionType): IJtd<GraphQLJtdMetadata> {
  return {
    metadata: {
      name: union.name,
      union: true,
    },
    discriminator: "__typename",
    mapping: union.getTypes().reduce((o, t) => {
      o[t.name] = { ref: t.name };
      return o;
    }, {} as IJtdDict),
  };
}

function isUserType<T extends GraphQLNamedType>(ctor: new (...args: any[]) => T) {
  return (f: GraphQLNamedType): f is T => f instanceof ctor && f.name.indexOf("__") !== 0;
}

/** Maps every input object, object, interface, union and enum, in that order, skipping introspection types. */
export function createTypes(schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDOptions) {
  const types = schemaConfig.types;
  return [
    ...types.filter(isUserType(GraphQLInputObjectType)).map((i) => objectMapper(i, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLObjectType)).map((o) => objectMapper(o, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLInterfaceType)).map((i) => objectMapper(i, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLUnionType)).map((u) => unionMapper(u)),
    ...types.filter(isUserType(GraphQLEnumType)).map((enumType) => {
      return {
        metadata: {
          name: enumType.name,
        },
        enum: enumType.getValues().map((v) => v.name),
      } as IJtd<GraphQLJtdMetadata>;
    }),
  ];
}

export function generateJTDFromTypes(types: IJtd<GraphQLJtdMetadata>[], metadata: JtdRootMetadata = {}): JtdRootDocument {
  const definitions = types
    .filter((t) => !t.metadata?.rootElement)
    .reduce((o, t) => {
      if (t.metadata?.name) {
        o[t.metadata.name] = t;
      }
      return o;
    }, {} as IJtdDict<GraphQLJtdMetadata>);
  const optionalProperties = types
    .filter((t) => t.metadata?.rootElement)
    .reduce((o, t) => {
      if (t.metadata?.name) {
        o[t.metadata.name] = t;
      }
      return o;
    }, {} as IJtdDict<GraphQLJtdMetadata>);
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

export function generateJDTFromSchema(schema: GraphQLSchema, options?: generateJTDOptions) {
  const schemaConfig = schema.toConfig();
  const types = createTypes(schemaConfig, options);
  return generateJTDFromTypes(types, getRootMetadata(schemaConfig));
}

export const generateJDTMinFromSchema = gjmfs;

export interface JtdCurrentObject {
  /** `GraphQLObjectType`, `GraphQLInputObjectType` or `GraphQLInterfaceType`. */
  type: string;
  data: GraphQLInputObjectTypeConfig | GraphQLObjectTypeConfig<any, any> | GraphQLInterfaceTypeConfig<any, any>;
}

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
