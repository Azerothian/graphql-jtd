import logger from "./utils/logger";
import {
  GraphQLFieldConfigArgumentMap,
  GraphQLInputObjectType,
  GraphQLInputObjectTypeConfig,
  GraphQLInterfaceType,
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
import { IJtdMin, IJtdMinDict, JtdMinType } from "@azerothian/jtd-types";
import { GraphQLSchemaNormalizedConfig } from "graphql/type/schema";
import { GraphQLJtdMinMetadata, JtdCurrentObject, JtdMinRootDocument, JtdRootMetadata, generateJTDMinOptions, getImplementations, getRootMetadata } from ".";

type ObjectLikeType = GraphQLObjectType | GraphQLInputObjectType | GraphQLInterfaceType;

/** Wraps the named type's definition in `el` for each list level, with `rq` at every non-null level. */
function wrap(fieldType: GraphQLType, namedDef: IJtdMin): IJtdMin {
  const required = fieldType instanceof GraphQLNonNull;
  const type: GraphQLType = required ? (fieldType as GraphQLNonNull<GraphQLType>).ofType : fieldType;
  const typeDef: IJtdMin = type instanceof GraphQLList ? { el: wrap(type.ofType, namedDef) } : { ...namedDef };
  if (required) {
    typeDef.rq = true;
  }
  return typeDef;
}

function createType(fieldType: GraphQLType, name: string, currentObject: JtdCurrentObject, options?: generateJTDMinOptions): IJtdMin {
  const type = getNamedType(fieldType);
  const typeName = type.toString();
  let namedDef: IJtdMin;
  let isScaler = false;
  if (type instanceof GraphQLScalarType) {
    isScaler = true;
    switch (typeName) {
      case "Int":
        namedDef = { t: JtdMinType.INT32 };
        break;
      case "ID":
        namedDef = { t: JtdMinType.STRING, md: { id: true } };
        break;
      case "String":
        namedDef = { t: JtdMinType.STRING };
        break;
      case "Float":
        namedDef = { t: JtdMinType.FLOAT32 };
        break;
      case "Boolean":
        namedDef = { t: JtdMinType.BOOLEAN };
        break;
      default: {
        const customScalarType = options?.customScalarResolver?.(name, type, currentObject);
        if (customScalarType) {
          namedDef = { t: customScalarType };
        } else {
          namedDef = { t: JtdMinType.UNKNOWN };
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

export function createArguments(argMap: GraphQLFieldConfigArgumentMap | undefined, currentObject: JtdCurrentObject, options?: generateJTDMinOptions): IJtdMinDict | undefined {
  if (argMap) {
    const keys = Object.keys(argMap);
    if (keys.length > 0) {
      return keys.reduce((o, k) => {
        o[k] = createType(argMap[k].type, k, currentObject, options);
        return o;
      }, {} as IJtdMinDict);
    }
  }
  return undefined;
}

function objectMapper(obj: ObjectLikeType, schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDMinOptions) {
  const objectConfig = obj.toConfig();
  const objType = obj[Symbol.toStringTag];
  const currentObject = {
    type: objType,
    data: objectConfig,
  };
  const metadata: GraphQLJtdMinMetadata = {
    n: objectConfig.name,
  };
  if (obj === schemaConfig.query || obj === schemaConfig.mutation || obj === schemaConfig.subscription) {
    metadata.re = true;
  }
  if (obj instanceof GraphQLInterfaceType) {
    metadata.if = true;
    metadata.im = getImplementations(obj, schemaConfig);
  }
  const fields = objectConfig.fields as GraphQLObjectTypeConfig<any, any>["fields"] | GraphQLInputObjectTypeConfig["fields"];
  return Object.keys(fields).reduce(
    (o, k) => {
      const field = (fields as any)[k];
      const typeDef = createType(field.type, k, currentObject, options);
      if (!(obj instanceof GraphQLInputObjectType)) {
        typeDef.args = createArguments(field.args, currentObject, options);
      }
      if (!o.p) {
        o.p = {};
      }
      o.p[k] = typeDef;
      return o;
    },
    {
      md: metadata,
      p: {},
    } as IJtdMin<GraphQLJtdMinMetadata>
  );
}

function unionMapper(union: GraphQLUnionType): IJtdMin<GraphQLJtdMinMetadata> {
  return {
    md: {
      n: union.name,
      un: true,
    },
    d: "__typename",
    mp: union.getTypes().reduce((o, t) => {
      o[t.name] = { ref: t.name };
      return o;
    }, {} as IJtdMinDict),
  };
}

function isUserType<T extends GraphQLNamedType>(ctor: new (...args: any[]) => T) {
  return (f: GraphQLNamedType): f is T => f instanceof ctor && f.name.indexOf("__") !== 0;
}

/** Maps every input object, object, interface, union and enum, in that order, skipping introspection types. */
export function createTypes(schemaConfig: GraphQLSchemaNormalizedConfig, options?: generateJTDMinOptions) {
  const types = schemaConfig.types;
  return [
    ...types.filter(isUserType(GraphQLInputObjectType)).map((i) => objectMapper(i, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLObjectType)).map((o) => objectMapper(o, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLInterfaceType)).map((i) => objectMapper(i, schemaConfig, options)),
    ...types.filter(isUserType(GraphQLUnionType)).map((u) => unionMapper(u)),
    ...types.filter(isUserType(GraphQLEnumType)).map((enumType) => {
      return {
        md: {
          n: enumType.name,
        },
        em: enumType.getValues().map((v) => v.name),
      } as IJtdMin<GraphQLJtdMinMetadata>;
    }),
  ];
}

export function generateJTDMinFromTypes(types: IJtdMin<GraphQLJtdMinMetadata>[], metadata: JtdRootMetadata = {}): JtdMinRootDocument {
  const definitions = types
    .filter((t) => !t.md?.re) // filter rootElement
    .reduce((o, t) => {
      if (t.md?.n) {
        o[t.md.n] = t;
      }
      return o;
    }, {} as IJtdMinDict<GraphQLJtdMinMetadata>);
  const optionalProperties = types
    .filter((t) => t.md?.re)
    .reduce((o, t) => {
      if (t.md?.n) {
        o[t.md.n] = t;
      }
      return o;
    }, {} as IJtdMinDict<GraphQLJtdMinMetadata>);
  return {
    md: metadata,
    def: definitions,
    p: optionalProperties,
  };
}

export function generateJDTMinFromSchema(schema: GraphQLSchema, options?: generateJTDMinOptions) {
  const schemaConfig = schema.toConfig();
  const types = createTypes(schemaConfig, options);
  return generateJTDMinFromTypes(types, getRootMetadata(schemaConfig));
}
