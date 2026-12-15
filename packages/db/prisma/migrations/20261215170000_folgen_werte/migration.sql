-- AlterEnum: an entitlement from the free follower tier (E-2, F-41). On its
-- own, so that the next migration may use the value.
ALTER TYPE "entitlement_source" ADD VALUE 'follow';
