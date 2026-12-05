import { JtdType } from "@azerothian/jtd-types";
import {generateJDTFromSchema} from "../src/index";
import customSchema from "./utils/custom-schema";
import demoSchema from "./utils/demo-schema";
import { buildSchema } from "graphql";


test("jtd schema - root elements test", () => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema.optionalProperties?.Query).not.toBeNull();
  expect(rootSchema.optionalProperties?.Mutation).not.toBeNull();
  expect(rootSchema.optionalProperties?.Query.metadata?.name).toEqual("Query")
  expect(rootSchema.optionalProperties?.Query.metadata?.rootElement).toEqual(true)
});

test("jtd schema - arguments test", () => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  const queryTest1 = rootSchema.optionalProperties?.Query.properties?.queryTest1;
  expect(queryTest1?.arguments).not.toBeNull();
    // .definitions?.Person.arguments?.req?.type).toEqual(JtdType.STRING);
});


test("jtd schema - basic types - input and result", async() => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.definitions?.test1Result).toBeDefined();
  expect(rootSchema.definitions?.test1input1).toBeDefined();
});


test("jtd schema - basic types - boolean", async() => {
  const rootSchema = generateJDTFromSchema(demoSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.testBoolean?.type).toBe(JtdType.BOOLEAN);
});

test("jtd schema - custom types - no resolver", async() => {
  const rootSchema = generateJDTFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.date?.type).toBe(JtdType.UNKNOWN);
});


test("jtd schema - custom types - with custom resolver", async() => {
  const rootSchema = generateJDTFromSchema(customSchema, {
    customScalarResolver: (name, type) => {
      if (type.toString() === "GQLTDate") {
        return JtdType.TIMESTAMP;
      }
      return undefined
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.date?.type).toBe(JtdType.TIMESTAMP);
});


test("jtd schema - id type", async() => {
  const rootSchema = generateJDTFromSchema(customSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.id?.type).toBe(JtdType.STRING);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.id?.metadata?.id).toBe(true);
  expect(rootSchema.optionalProperties?.Query?.optionalProperties?.hello?.metadata).toBeUndefined();
});



test("jtd schema - custom types - scalarPostProcessor", async() => {


  const testSchema = buildSchema(`
    type PageInfo {
      hasNextPage: Boolean
      hasPreviousPage: Boolean
      startCursor: String
      endCursor: String
    }
    
    
    type Parent {
      id: ID
      children: ChildEdge
    }
    
    type ChildEdge {
      edges: [ChildNode]
      pageInfo: PageInfo
    }
    type ChildNode {
      node: Child
    }
    type Child {
      id: ID
      parent: Parent
      parentId: ID
    }
    type Models {
      children: [ChildEdge]
    }
    type Query {
      models: Models
    }
    `, {
      
    });
    
    


  const rootSchema = generateJDTFromSchema(testSchema, {
    scalarPostProcessor: (typeDef, name, type, currentObject, isScalarType) => {
      if(name === "parentId" && typeDef.metadata) {
        typeDef.metadata = {...typeDef.metadata, name: "parent"};
      }
      return typeDef;
    }
  });
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.definitions?.Child?.optionalProperties?.parentId?.metadata?.name).toEqual("parent");
});


test("jtd schema - test required input", async() => {
  const testSchema = buildSchema(`
    input ChildInput {
      parentId: ID!
    }
    type Child {
      id: ID
      parentId: ID!
    }

    type Mutation {
      crateChild(input: ChildInput): Child
    }
    `, {
     
    });

  const rootSchema = generateJDTFromSchema(testSchema);
  expect(rootSchema).toBeDefined();
  expect(rootSchema?.definitions?.ChildInput?.properties?.parentId?.nullable).toEqual(false);
});

const shapes = buildSchema(`
  interface Node { id: ID! }
  type User implements Node { id: ID! friends: [User!]! }
  type Post implements Node { id: ID! }
  union SearchResult = User | Post
  enum Level { LOW HIGH }
  scalar Date
  type Query {
    tags: [String]
    required: [String!]!
    matrix: [[Int!]]!
    levels: [Level!]
    dates: [[Date!]]
    node(id: ID!): Node
    search: [SearchResult!]!
  }
  type Subscription { postAdded: Post! }
`);

test("jtd schema - lists keep their item type at every level", () => {
  const query = generateJDTFromSchema(shapes).optionalProperties.Query;
  expect(query.optionalProperties?.tags).toEqual({ elements: { type: "string", nullable: true }, nullable: true });
  expect(query.properties?.required).toEqual({ elements: { type: "string", nullable: false }, nullable: false });
  expect(JSON.stringify(query.properties?.matrix)).toEqual(
    `{"elements":{"elements":{"type":"int32","nullable":false},"nullable":true},"nullable":false}`
  );
  expect(query.optionalProperties?.levels).toEqual({ elements: { ref: "Level", nullable: false }, nullable: true });
});

test("jtd schema - interfaces and unions are refs with definitions", () => {
  const root = generateJDTFromSchema(shapes);
  const query = root.optionalProperties.Query;
  expect(query.optionalProperties?.node?.ref).toEqual("Node");
  expect(query.properties?.search?.elements?.ref).toEqual("SearchResult");
  expect(JSON.stringify(root.definitions.Node)).toEqual(
    `{"metadata":{"name":"Node","interface":true,"implementations":["User","Post"]},"properties":{"id":{"type":"string","metadata":{"id":true},"nullable":false}},"optionalProperties":{}}`
  );
  expect(JSON.stringify(root.definitions.SearchResult)).toEqual(
    `{"metadata":{"name":"SearchResult","union":true},"discriminator":"__typename","mapping":{"User":{"ref":"User"},"Post":{"ref":"Post"}}}`
  );
});

test("jtd schema - custom scalar resolver gets the named type inside lists", () => {
  const seen: string[] = [];
  const root = generateJDTFromSchema(shapes, {
    customScalarResolver: (name, type) => {
      seen.push(type.toString());
      return JtdType.TIMESTAMP;
    },
  });
  expect(seen).toEqual(["Date"]);
  expect(root.optionalProperties.Query.optionalProperties?.dates?.elements?.elements?.type).toEqual(JtdType.TIMESTAMP);
});

test("jtd schema - root metadata names subscription", () => {
  const root = generateJDTFromSchema(shapes);
  expect(root.metadata).toEqual({ query: "Query", subscription: "Subscription" });
  expect(root.optionalProperties.Subscription).toBeDefined();
});
