-- Roles the user wants at this company; empty means the profile's own roles.
ALTER TABLE "CompanyWatch" ADD COLUMN "roles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
