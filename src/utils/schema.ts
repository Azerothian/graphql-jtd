import {
  GraphQLEnumType,
  GraphQLInputObjectType,
  GraphQLInputObjectTypeConfig,
  GraphQLInterfaceType,
  GraphQLInterfaceTypeConfig,
  GraphQLNamedType,
  GraphQLObjectType,
  GraphQLObjectTypeConfig,
  GraphQLSchema,
  GraphQLUnionType,
} from "graphql";

export type ObjectLikeType = GraphQLObjectType | GraphQLInputObjectType | GraphQLInterfaceType;

export interface LazyCurrentObject {
  /** `GraphQLObjectType`, `GraphQLInputObjectType` or `GraphQLInterfaceType`. */
  type: string;
  data: GraphQLInputObjectTypeConfig | GraphQLObjectTypeConfig<any, any> | GraphQLInterfaceTypeConfig<any, any>;
}

export interface PartitionedTypes {
  inputObjects: GraphQLInputObjectType[];
  objects: GraphQLObjectType[];
  interfaces: GraphQLInterfaceType[];
  unions: GraphQLUnionType[];
  enums: GraphQLEnumType[];
}

class LazyCurrentObjectImpl implements LazyCurrentObject {
  readonly type: string;
  #obj: ObjectLikeType;
  #data: LazyCurrentObject["data"] | undefined;

  constructor(obj: ObjectLikeType) {
    this.type = obj[Symbol.toStringTag];
    this.#obj = obj;
  }

  get data(): LazyCurrentObject["data"] {
    if (this.#data === undefined) {
      this.#data = this.#obj.toConfig();
    }
    return this.#data;
  }

  set data(value: LazyCurrentObject["data"]) {
    this.#data = value;
  }
}

/**
 * Creates a `JtdCurrentObject` whose `data` (`obj.toConfig()`) is computed lazily on first access,
 * avoiding expensive field/argument config cloning when callbacks don't inspect `currentObject.data`.
 */
export function createLazyCurrentObject(obj: ObjectLikeType): LazyCurrentObject {
  return new LazyCurrentObjectImpl(obj);
}

/** Partitions a type list into user-defined type buckets in a single pass, skipping `__` introspection types. */
export function partitionTypes(types: ReadonlyArray<GraphQLNamedType>): PartitionedTypes {
  const inputObjects: GraphQLInputObjectType[] = [];
  const objects: GraphQLObjectType[] = [];
  const interfaces: GraphQLInterfaceType[] = [];
  const unions: GraphQLUnionType[] = [];
  const enums: GraphQLEnumType[] = [];

  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const name = t.name;
    if (name.charCodeAt(0) === 95 && name.charCodeAt(1) === 95) {
      continue;
    }
    if (t instanceof GraphQLObjectType) {
      objects.push(t);
    } else if (t instanceof GraphQLInputObjectType) {
      inputObjects.push(t);
    } else if (t instanceof GraphQLInterfaceType) {
      interfaces.push(t);
    } else if (t instanceof GraphQLUnionType) {
      unions.push(t);
    } else if (t instanceof GraphQLEnumType) {
      enums.push(t);
    }
  }

  return { inputObjects, objects, interfaces, unions, enums };
}

/** Partitions `schema.getTypeMap()` into user-defined type buckets in a single pass. */
export function partitionTypeMap(typeMap: Readonly<Record<string, GraphQLNamedType>>): PartitionedTypes {
  const inputObjects: GraphQLInputObjectType[] = [];
  const objects: GraphQLObjectType[] = [];
  const interfaces: GraphQLInterfaceType[] = [];
  const unions: GraphQLUnionType[] = [];
  const enums: GraphQLEnumType[] = [];

  const names = Object.keys(typeMap);
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (name.charCodeAt(0) === 95 && name.charCodeAt(1) === 95) {
      continue;
    }
    const t = typeMap[name];
    if (t instanceof GraphQLObjectType) {
      objects.push(t);
    } else if (t instanceof GraphQLInputObjectType) {
      inputObjects.push(t);
    } else if (t instanceof GraphQLInterfaceType) {
      interfaces.push(t);
    } else if (t instanceof GraphQLUnionType) {
      unions.push(t);
    } else if (t instanceof GraphQLEnumType) {
      enums.push(t);
    }
  }

  return { inputObjects, objects, interfaces, unions, enums };
}

/** Builds an `interface -> implementing object type names` map in a single pass over object types. */
export function buildImplementationsMap(objects: ReadonlyArray<GraphQLObjectType>): Map<GraphQLInterfaceType, string[]> {
  const map = new Map<GraphQLInterfaceType, string[]>();
  for (let i = 0; i < objects.length; i++) {
    const obj = objects[i];
    const ifaces = obj.getInterfaces();
    for (let j = 0; j < ifaces.length; j++) {
      const iface = ifaces[j];
      let list = map.get(iface);
      if (list === undefined) {
        list = [obj.name];
        map.set(iface, list);
      } else {
        list.push(obj.name);
      }
    }
  }
  return map;
}

/** Returns the object type names implementing an interface directly from `GraphQLSchema`'s precomputed map. */
export function getInterfaceImplementationNames(schema: GraphQLSchema, iface: GraphQLInterfaceType): string[] {
  const implObjects = schema.getImplementations(iface).objects;
  const names = new Array<string>(implObjects.length);
  for (let i = 0; i < implObjects.length; i++) {
    names[i] = implObjects[i].name;
  }
  return names;
}
