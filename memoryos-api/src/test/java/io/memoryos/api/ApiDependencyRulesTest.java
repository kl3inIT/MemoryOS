package io.memoryos.api;

import static com.tngtech.archunit.base.DescribedPredicate.not;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAnyPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

/**
 * ADR 0035: Spring Modulith verifies only {@code core}, and the API scans all of {@code io.memoryos}, so nothing else
 * keeps it off Search's internal packages. It may use Search only through the root and the published surfaces.
 */
class ApiDependencyRulesTest {
    private final JavaClasses apiClasses = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("io.memoryos.api");

    @Test
    void theApiUsesSearchOnlyThroughItsPublishedSurfaces() {
        noClasses()
                .that().resideInAPackage("io.memoryos.api..")
                .should().dependOnClassesThat(resideInAPackage("io.memoryos.retrieval..")
                        .and(not(resideInAnyPackage(
                                "io.memoryos.retrieval",
                                "io.memoryos.retrieval.query",
                                "io.memoryos.retrieval.reading",
                                "io.memoryos.retrieval.shelf",
                                // Temporary: SearchSettingsController and its contracts use the settings internals
                                // until Search publishes an administration facade.
                                "io.memoryos.retrieval.settings.."))))
                .because("every Search read is authorized behind the published surfaces")
                .check(apiClasses);
    }
}
