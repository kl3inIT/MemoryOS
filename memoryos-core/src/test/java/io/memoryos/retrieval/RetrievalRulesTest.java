package io.memoryos.retrieval;

import static com.tngtech.archunit.base.DescribedPredicate.not;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import org.junit.jupiter.api.Test;

/** ADR 0035: the rules inside {@code retrieval} that Spring Modulith, which sees only module boundaries, cannot state. */
class RetrievalRulesTest {
    private final JavaClasses classes = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("io.memoryos");

    @Test
    void configIsALeaf() {
        noClasses()
                .that().resideInAPackage("io.memoryos.retrieval.config..")
                .should().dependOnClassesThat(resideInAPackage("io.memoryos.retrieval..")
                        .and(not(resideInAPackage("io.memoryos.retrieval.config.."))))
                .because("every internal package of Search reads its configuration, so it may read none of them")
                .check(classes);
    }
}
