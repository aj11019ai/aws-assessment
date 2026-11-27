import { buildSchema } from "graphql";

export const typeDefs = /* GraphQL */ `
  type Item {
    id: ID!
    title: String!
    description: String
    createdAt: String!
  }

  type Stats {
    totalItems: Int!
    latestItemAt: String
    generatedAt: String!
    "Which service produced the numbers (the private Fargate GraphQL service)"
    source: String!
  }

  type Query {
    health: String!
    items(limit: Int = 50): [Item!]!
    item(id: ID!): Item
    stats: Stats!
  }

  type Mutation {
    createItem(title: String!, description: String): Item!
    deleteItem(id: ID!): Boolean!
  }

  type Subscription {
    itemCreated: Item!
  }
`;

export const schema = buildSchema(typeDefs);
